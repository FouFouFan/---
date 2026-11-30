// T3-6 人机对局控制（AI-06/07/08）：思考锁、300–700ms 反馈、胜负/和棋、用时。
const test = require('node:test');
const assert = require('node:assert/strict');
const AiGame = require('../client/ai-game.js');
const AI = require('../client/ai.js');

/** 构造带记录能力的棋盘视图与 DOM 元素替身 */
function makeDeps(random) {
  const calls = { interactive: [], hover: [] };
  const boardView = {
    board: null,
    handler: null,
    setBoard(b) { this.board = b; },
    reset() {},
    onMove(fn) { this.handler = fn; },
    setInteractive(v) { calls.interactive.push(v); },
    setHoverEnabled(v) { calls.hover.push(v); },
    setHoverColor() {},
    setLastMove() {},
    animateMove() {},
    render() {},
  };
  function el() {
    const listeners = {};
    return {
      hidden: false,
      textContent: '',
      title: '',
      dataset: {},
      addEventListener(type, fn) { listeners[type] = fn; },
      click() { if (listeners.click) listeners.click(); },
    };
  }
  const elements = {
    gameInfo: el(), turnLabel: el(), countdown: el(), roundTime: el(),
    matchOverlay: el(), resultOverlay: el(), resultTitle: el(),
    resultMessage: el(), resultButton: el(), resultHomeButton: el(),
  };
  const records = [];
  const stats = { wins: 0, losses: 0, draws: 0 };
  const resultView = {
    shown: [],
    hidden: 0,
    show(config) { resultView.shown.push(config); },
    hide() { resultView.hidden += 1; },
    isOpen() { return false; },
  };
  return {
    boardView,
    elements,
    calls,
    records,
    resultView,
    statsStore: {
      record(entry) {
        records.push(entry);
        if (entry.result === 'win') stats.wins += 1;
        else if (entry.result === 'loss') stats.losses += 1;
        else stats.draws += 1;
        return Object.assign({}, stats);
      },
    },
    random: random || (() => 0),
    playSound() {},
    unlockAudio() {},
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('执子偏好：黑/白直接生效，auto 由随机数决定（AI-01/09）', () => {
  assert.equal(AiGame.resolveHumanColor('black', () => 0.9), 'black');
  assert.equal(AiGame.resolveHumanColor('white', () => 0.1), 'white');
  assert.equal(AiGame.resolveHumanColor('auto', () => 0), 'black');
  assert.equal(AiGame.resolveHumanColor('auto', () => 0.9), 'white');
});

test('思考反馈固定在 300–700ms（AI-06）', () => {
  assert.equal(AiGame.thinkDelay(() => 0), 300);
  assert.equal(AiGame.thinkDelay(() => 0.999), 700);
  assert.equal(AiGame.THINK_MIN, 300);
  assert.equal(AiGame.THINK_MAX, 700);
});

test('用时格式化为 m:ss（AI-08）', () => {
  assert.equal(AiGame.formatClock(0), '0:00');
  assert.equal(AiGame.formatClock(61000), '1:01');
  assert.equal(AiGame.formatClock(300000), '5:00');
});

test('人类执黑先行：开局可落子，落子后进入思考锁（AI-06）', async () => {
  const deps = makeDeps();
  const game = AiGame.create(deps);
  const state = game.start({ difficulty: 'easy', preferredColor: 'black' });

  assert.equal(state.humanColor, 'black');
  assert.equal(state.thinking, false);
  assert.equal(deps.calls.interactive.at(-1), true);

  deps.boardView.handler({ row: 7, col: 7 });
  assert.equal(state.board[7][7], 'black');
  assert.equal(state.thinking, true);
  assert.equal(deps.calls.interactive.at(-1), false);
  assert.equal(deps.elements.turnLabel.textContent, 'AI 思考中…');

  await wait(400);
  const stones = state.board.flat().filter(Boolean);
  assert.equal(stones.length, 2); // 人类 1 子 + AI 1 子
  assert.equal(state.turn, 'black');
  assert.equal(state.thinking, false);
  assert.equal(deps.calls.interactive.at(-1), true);
  game.stop();
});

test('人类执白时 AI 执黑先行，且思考期间锁定输入（AI-06）', async () => {
  const deps = makeDeps();
  const game = AiGame.create(deps);
  const state = game.start({ difficulty: 'easy', preferredColor: 'white' });

  assert.equal(state.aiColor, 'black');
  assert.equal(state.thinking, true);
  assert.equal(deps.calls.interactive.at(-1), false);

  await wait(400);
  assert.equal(state.board.flat().filter(Boolean).length, 1);
  assert.equal(state.turn, 'white');
  assert.equal(deps.calls.interactive.at(-1), true);
  game.stop();
});

test('五连判胜并显示结果（AI-07）', () => {
  const deps = makeDeps();
  const game = AiGame.create(deps);
  const state = game.start({ difficulty: 'easy', preferredColor: 'black' });
  [[7, 3], [7, 4], [7, 5], [7, 6]].forEach(([r, c]) => { state.board[r][c] = 'black'; });

  deps.boardView.handler({ row: 7, col: 7 });
  assert.equal(state.finished, true);
  const shown = deps.resultView.shown.at(-1);
  assert.equal(shown.outcome, 'win');
  assert.equal(shown.mode, 'ai');
  assert.match(shown.detail, /本局用时/);
  assert.equal(shown.stats.wins, 1);
  assert.equal(deps.calls.interactive.at(-1), false);
  game.stop();
});

test('满盘无五连判和棋（AI-07）', () => {
  const deps = makeDeps();
  const game = AiGame.create(deps);
  const state = game.start({ difficulty: 'easy', preferredColor: 'black' });

  // 用 3x3 小棋盘替换：不可能出现五连，最后一手后必为和棋
  state.board = [
    ['black', 'white', 'black'],
    ['white', 'black', 'white'],
    ['black', 'white', null],
  ];
  deps.boardView.handler({ row: 2, col: 2 });

  assert.equal(state.finished, true);
  assert.equal(AI.boardIsFull(state.board), true);
  assert.equal(deps.resultView.shown.at(-1).outcome, 'draw');
  assert.equal(deps.resultView.shown.at(-1).reason, 'draw');
  game.stop();
});

test('停止后不再执行待定的 AI 落子（路由卸载清理）', async () => {
  const deps = makeDeps();
  const game = AiGame.create(deps);
  const state = game.start({ difficulty: 'easy', preferredColor: 'white' });
  game.stop();

  await wait(400);
  assert.equal(state.board.flat().filter(Boolean).length, 0);
});

// ---------- 结算与再开（T3-7 / AI-09/10） ----------

/** 让人类在 (7,7) 连成五子，触发终局 */
function winAsHuman(deps, game, state) {
  [[7, 3], [7, 4], [7, 5], [7, 6]].forEach(([r, c]) => { state.board[r][c] = 'black'; });
  deps.boardView.handler({ row: 7, col: 7 });
}

test('终局按 AI 模式记账一次，字段正确且幂等（AI-10 / STAT-02）', () => {
  const deps = makeDeps();
  const game = AiGame.create(deps);
  const state = game.start({ difficulty: 'easy', preferredColor: 'black' });
  winAsHuman(deps, game, state);

  assert.equal(deps.records.length, 1);
  const entry = deps.records[0];
  assert.equal(entry.id, state.id);
  assert.equal(entry.mode, 'ai');
  assert.equal(entry.result, 'win');
  assert.equal(entry.color, 'black');
  assert.equal(entry.turns, 5);

  // 终局后的重复点击不会再次记账
  deps.boardView.handler({ row: 7, col: 8 });
  deps.boardView.handler({ row: 7, col: 9 });
  assert.equal(deps.records.length, 1);
  game.stop();
});

test('和棋记为 draw，中途停止不记账（AI-10）', () => {
  const drawDeps = makeDeps();
  const drawGame = AiGame.create(drawDeps);
  const drawState = drawGame.start({ difficulty: 'easy', preferredColor: 'black' });
  drawState.board = [
    ['black', 'white', 'black'],
    ['white', 'black', 'white'],
    ['black', 'white', null],
  ];
  drawDeps.boardView.handler({ row: 2, col: 2 });
  assert.equal(drawDeps.records.length, 1);
  assert.equal(drawDeps.records[0].result, 'draw');
  drawGame.stop();

  const quitDeps = makeDeps();
  const quitGame = AiGame.create(quitDeps);
  quitGame.start({ difficulty: 'easy', preferredColor: 'black' });
  quitDeps.boardView.handler({ row: 7, col: 7 });
  quitGame.stop(); // 对局未结束就离开
  assert.equal(quitDeps.records.length, 0);
});

test('再来一局保留难度与执子，清空棋盘、计时与记账标记（AI-09）', () => {
  const deps = makeDeps();
  const game = AiGame.create(deps);
  const first = game.start({ difficulty: 'easy', preferredColor: 'black' });
  winAsHuman(deps, game, first);

  deps.resultView.shown.at(-1).onPrimary();
  const next = game.getState();
  assert.notEqual(next, first);
  assert.equal(next.humanColor, 'black');
  assert.equal(next.difficulty, 'easy');
  assert.equal(next.board.flat().filter(Boolean).length, 0);
  assert.equal(next.recorded, false);
  assert.equal(next.finished, false);
  assert.notEqual(next.id, first.id);
  assert.ok(deps.resultView.hidden > 0); // 新局开始时收起结算浮层
  assert.equal(deps.records.length, 1); // 新局未结束，不新增记录
  game.stop();
});

test('随机执子在再来一局时重新随机（AI-09）', () => {
  const sequence = [0.1, 0.9, 0.8, 0.7];
  let index = 0;
  const deps = makeDeps(() => sequence[index++ % sequence.length]);
  const game = AiGame.create(deps);

  const first = game.start({ difficulty: 'easy', preferredColor: 'auto' });
  assert.equal(first.humanColor, 'black');

  winAsHuman(deps, game, first);
  deps.resultView.shown.at(-1).onPrimary();
  const next = game.getState();
  assert.equal(next.humanColor, 'white'); // 重新随机为白
  assert.equal(next.aiColor, 'black');
  game.stop();
});

// ---------- 退出与认输（T5-4 / NAV-03） ----------

test('退出对局：确认后结束本局且不计战绩，并回首页', () => {
  const deps = makeDeps();
  let exited = 0;
  deps.confirm = () => true;
  deps.onExit = () => { exited += 1; };
  const game = AiGame.create(deps);
  game.start({ difficulty: 'easy', preferredColor: 'black' });

  game.requestExit();

  assert.equal(game.getState().finished, true);
  assert.equal(exited, 1);
  assert.equal(deps.records.length, 0); // 不计战绩
  game.stop();
});

test('退出对局：取消确认时继续对局', () => {
  const deps = makeDeps();
  let exited = 0;
  deps.confirm = () => false;
  deps.onExit = () => { exited += 1; };
  const game = AiGame.create(deps);
  game.start({ difficulty: 'easy', preferredColor: 'black' });

  game.requestExit();

  assert.equal(game.getState().finished, false);
  assert.equal(exited, 0);
  game.stop();
});

test('退出后不再执行待定的 AI 落子', async () => {
  const deps = makeDeps();
  deps.confirm = () => true;
  deps.onExit = () => {};
  const game = AiGame.create(deps);
  const state = game.start({ difficulty: 'easy', preferredColor: 'white' }); // AI 执黑先行
  game.requestExit();

  await wait(400);
  assert.equal(state.board.flat().filter(Boolean).length, 0);
});
