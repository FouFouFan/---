// 人机对局控制（T3-6 / AI-06/07/08）：本地引擎、思考锁、300–700ms 反馈、胜负/和棋、用时显示。
// 不建立 WebSocket；棋盘绘制复用 board-view.js，AI 计算复用 ai.js。
// 双环境：Node require（纯函数可测）+ 浏览器 window.Gomoku.AiGame。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./ai.js'), require('./move-renderer.js'));
  } else {
    root.Gomoku = root.Gomoku || {};
    root.Gomoku.AiGame = factory(root.Gomoku.AI, root.Gomoku.MoveRenderer);
  }
})(typeof self !== 'undefined' ? self : this, function (AI, MoveRenderer) {
  'use strict';

  var THINK_MIN = 300;
  var THINK_MAX = 700;
  var EXIT_CONFIRM_TEXT = '退出将结束当前对局（不计战绩），确定退出吗？';
  var LEAVE_CONFIRM_TEXT = '离开将结束当前对局（不计战绩），确定离开吗？';

  /** 解析执子偏好；auto 时用随机数分配（AI-01/09） */
  function resolveHumanColor(preferred, rng) {
    if (preferred === 'black' || preferred === 'white') return preferred;
    return (rng || Math.random)() < 0.5 ? 'black' : 'white';
  }

  /** AI 思考反馈时长：300–700ms（AI-06） */
  function thinkDelay(rng) {
    return Math.floor(THINK_MIN + (rng || Math.random)() * (THINK_MAX - THINK_MIN + 1));
  }

  /** 毫秒 → m:ss（本局/回合用时，不判负） */
  function formatClock(ms) {
    var total = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }

  /**
   * 创建人机对局控制器。
   * deps: { boardView, elements, random?, playSound?, unlockAudio? }
   * elements: { gameInfo, turnLabel, countdown, roundTime, matchOverlay,
   *             resultOverlay, resultTitle, resultMessage, resultButton }
   */
  function create(deps) {
    var boardView = deps.boardView;
    var els = deps.elements;
    var random = deps.random || Math.random;
    var playSound = deps.playSound || function () {};
    var unlockAudio = deps.unlockAudio || function () {};
    var statsStore = deps.statsStore || (typeof window !== 'undefined' ? window.Gomoku.StatsStore : null);
    // 落子视觉层（T5-1）：与 PvP 共用同一套落子标记、动画、音效与输入锁
    var moveRenderer =
      deps.moveRenderer || MoveRenderer.create({ boardView: boardView, playSound: playSound });
    // 玩家条（T5-2）：与 PvP 共用同一实例，由 index.html 注入
    var playerBar = deps.playerBar || null;
    // 结算浮层（T5-3）：与 PvP 共用，由 index.html 注入
    var resultView = deps.resultView || null;
    var confirmFn =
      deps.confirm ||
      function (msg) {
        return typeof window !== 'undefined' ? window.confirm(msg) : false;
      };
    var exitToHome =
      deps.onExit ||
      function () {
        if (typeof window !== 'undefined' && window.Gomoku.router) window.Gomoku.router.navigate('home');
      };

    var state = null;
    var tickTimer = null;
    var thinkTimer = null;
    var lastConfig = null; // 再来一局保留难度与执子偏好（AI-09）
    var gameSeq = 0; // 对局序号：保证同一毫秒内 ID 也唯一（AI-10 幂等键）

    function stopTimers() {
      if (tickTimer) clearInterval(tickTimer);
      if (thinkTimer) clearTimeout(thinkTimer);
      tickTimer = null;
      thinkTimer = null;
    }

    /** 对局操作区（退出按钮）显隐，由 app.js 提供 */
    function setActionsVisible(visible) {
      if (typeof window !== 'undefined' && window.Gomoku.setGameActionsVisible) {
        window.Gomoku.setGameActionsVisible(visible);
      }
    }

    /** 中止当前对局：停止计时、结束状态，且不写入战绩（T5-4） */
    function abortGame() {
      if (!state) return;
      state.finished = true;
      state.thinking = false;
      stopTimers();
      setActionsVisible(false);
    }

    /** 退出按钮：确认后结束本局（不计战绩）并回首页 */
    function requestExit() {
      if (!state || state.finished) return;
      if (!confirmFn(EXIT_CONFIRM_TEXT)) return;
      abortGame();
      exitToHome();
    }

    /** 刷新本局/回合用时（AI-08：只显示，不判负） */
    function renderClock() {
      if (!state) return;
      var now = Date.now();
      els.countdown.textContent = formatClock(now - state.startedAt);
      els.countdown.dataset.state = 'normal';
      els.countdown.title = '本局用时';
      els.roundTime.hidden = false;
      els.roundTime.textContent = '回合 ' + formatClock(now - state.turnStartedAt);
    }

    function updateTurn() {
      if (!state) return;
      if (state.finished) els.turnLabel.textContent = '对局已结束';
      else if (state.thinking) els.turnLabel.textContent = 'AI 思考中…';
      else if (state.turn === state.humanColor) els.turnLabel.textContent = '轮到你落子';
      else els.turnLabel.textContent = '等待 AI 落子';
      els.gameInfo.dataset.turn = state.finished ? '' : state.turn;
      els.gameInfo.hidden = false;

      // AI-06：AI 回合与思考期间锁定输入；仅人类回合可落子与悬停
      var humanTurn = !state.finished && !state.thinking && state.turn === state.humanColor;
      moveRenderer.setInput(humanTurn, state.humanColor);
      // T5-2：当前回合高亮；AI 回合显示「思考中…」
      if (playerBar) {
        playerBar.setTurn(state.finished ? null : state.turn, {
          thinking: state.thinking && state.turn === state.aiColor,
        });
      }
    }

    /** 终局记账：仅调用一次，StatsStore 再按对局 ID 去重（AI-10 / STAT-02） */
    function recordResult(winner, reason) {
      if (state.recorded) return null;
      state.recorded = true;
      if (!statsStore) return null;

      var outcome = reason === 'draw' ? 'draw' : winner === state.humanColor ? 'win' : 'loss';
      var turns = state.board.reduce(function (total, row) {
        return total + row.filter(Boolean).length;
      }, 0);
      return statsStore.record({
        id: state.id,
        mode: 'ai',
        result: outcome,
        color: state.humanColor,
        turns: turns,
      });
    }

    /** 终局：五连判胜、满盘判和（AI-07）；结算展示统一走 ResultView（STAT-05） */
    function finish(winner, reason) {
      state.finished = true;
      state.thinking = false;
      stopTimers();
      updateTurn();
      renderClock();

      var outcome = reason === 'draw' ? 'draw' : winner === state.humanColor ? 'win' : 'lose';
      var stats = recordResult(winner, reason);
      setActionsVisible(false);

      if (resultView) {
        resultView.show({
          outcome: outcome,
          reason: reason,
          mode: 'ai',
          stats: stats,
          detail: '本局用时 ' + formatClock(Date.now() - state.startedAt),
          primaryText: '再来一局',
          secondaryText: '返回首页',
          onPrimary: function () {
            if (lastConfig) start(lastConfig);
          },
          onSecondary: function () {
            window.Gomoku.router.navigate('home');
          },
        });
      }
    }

    /** 检查终局；未结束则交换回合 */
    function afterMove(row, col, color) {
      moveRenderer.apply(row, col, color);

      if (AI.hasFive(state.board, row, col, color)) {
        finish(color, 'win');
        return;
      }
      if (AI.boardIsFull(state.board)) {
        finish(null, 'draw');
        return;
      }

      state.turn = AI.opposite(color);
      state.turnStartedAt = Date.now();
      updateTurn();
      renderClock();
      if (state.turn === state.aiColor) scheduleAi();
    }

    /** AI 回合：先展示 300–700ms 思考反馈，再同步计算并落子 */
    function scheduleAi() {
      if (!state || state.finished) return;
      state.thinking = true;
      updateTurn();

      thinkTimer = setTimeout(function () {
        thinkTimer = null;
        if (!state || state.finished || state.turn !== state.aiColor) return;

        var move = AI.chooseMove(state.board, {
          color: state.aiColor,
          difficulty: state.difficulty,
          seed: Date.now(),
        });
        state.thinking = false;
        if (!move) {
          finish(null, 'draw'); // 无合法落点等同于满盘和棋
          return;
        }
        state.board[move.row][move.col] = state.aiColor;
        afterMove(move.row, move.col, state.aiColor);
      }, thinkDelay(random));
    }

    /** 人类落子回调（由 board-view 上报空位坐标） */
    function onHumanMove(cell) {
      if (!state || state.finished || state.thinking || state.turn !== state.humanColor) return;
      if (!AI.isLegalMove(state.board, cell.row, cell.col)) return;
      unlockAudio();
      state.board[cell.row][cell.col] = state.humanColor;
      afterMove(cell.row, cell.col, state.humanColor);
    }

    /** 开始新对局：保留难度与执子偏好（随机则重新随机） */
    function start(config) {
      stopTimers();
      lastConfig = { difficulty: config.difficulty, preferredColor: config.preferredColor };
      var humanColor = resolveHumanColor(config.preferredColor, random);
      state = {
        id: 'ai-' + Date.now() + '-' + (++gameSeq),
        board: AI.createBoard(),
        humanColor: humanColor,
        aiColor: AI.opposite(humanColor),
        turn: 'black',
        difficulty: config.difficulty || 'normal',
        startedAt: Date.now(),
        turnStartedAt: Date.now(),
        thinking: false,
        finished: false,
        recorded: false,
      };

      boardView.setBoard(state.board);
      moveRenderer.reset();
      boardView.onMove(onHumanMove);
      // 玩家条：左己方（本机档案）、右 AI
      if (playerBar) {
        var profile =
          typeof window !== 'undefined' && window.Gomoku.ProfileStore ? window.Gomoku.ProfileStore.get() : null;
        playerBar.show({
          self: {
            nickname: profile && profile.nickname ? profile.nickname : '我',
            avatarId: profile && profile.avatarId ? profile.avatarId : 'maple',
            avatarDataUrl: profile ? profile.avatarDataUrl : null,
            color: humanColor,
          },
          opponent: { nickname: '枫间 AI', avatarId: 'maple' },
        });
      }
      els.matchOverlay.hidden = true;
      if (resultView) resultView.hide();
      else els.resultOverlay.hidden = true;
      els.gameInfo.hidden = false;
      setActionsVisible(true);
      // NAV-03：人机对局中切换路由需二次确认，确认后结束本局且不记账
      if (typeof window !== 'undefined' && window.Gomoku.router) {
        window.Gomoku.router.setLeaveGuard(function () {
          if (!state || state.finished) return true;
          if (!confirmFn(LEAVE_CONFIRM_TEXT)) return false;
          abortGame();
          return true;
        });
      }
      updateTurn();
      renderClock();
      tickTimer = setInterval(renderClock, 500);

      // 人类执白时 AI 执黑先行
      if (state.turn === state.aiColor) scheduleAi();
      return state;
    }

    return {
      /** 路由挂载：读取启动参数并开始；卸载时停止所有定时器 */
      mount: function (ctx) {
        var launch = window.Gomoku.aiLaunch;
        var settings = window.Gomoku.SettingsStore.get();
        var config = launch || {
          difficulty: window.Gomoku.AiView.toEngineDifficulty(settings.aiDifficulty),
          preferredColor: settings.preferredColor,
        };
        window.Gomoku.aiLaunch = null;
        start(config);
        if (ctx && ctx.onCleanup) {
          ctx.onCleanup(function () {
            stopTimers();
            if (typeof window !== 'undefined' && window.Gomoku.router) {
              window.Gomoku.router.setLeaveGuard(null);
            }
          });
        }
      },
      start: start,
      stop: stopTimers,
      requestExit: requestExit,
      getState: function () {
        return state;
      },
    };
  }

  return {
    THINK_MIN: THINK_MIN,
    THINK_MAX: THINK_MAX,
    resolveHumanColor: resolveHumanColor,
    thinkDelay: thinkDelay,
    formatClock: formatClock,
    create: create,
  };
});
