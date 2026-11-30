// 结算浮层（T5-3 / STAT-05、RULE-04）：PvP 与 AI 共用结果标题、原因文案、战绩增量与后续按钮。
// 只做展示与按钮分发，不判定胜负、不写战绩；结果来源由调用方决定（PvP 以服务端 game_over 为准）。
// 双环境：Node require（可测）+ 浏览器 window.Gomoku.ResultView。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Gomoku = root.Gomoku || {};
    root.Gomoku.ResultView = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TITLE = { win: '你赢了', lose: '你输了', draw: '和棋' };
  var MODE_LABEL = { pvp: '联机战绩', ai: '人机战绩' };

  // RULE-04：win / timeout / disconnect / resign / draw 全集
  var REASON_TEXT = {
    win: { win: '你率先连成五子', lose: '对手率先连成五子' },
    timeout: { win: '对手超时未落子', lose: '你超时未落子' },
    disconnect: { win: '对手断线', lose: '连接断开' },
    resign: { win: '对手认输', lose: '你已认输' },
    draw: { draw: '棋盘已满，双方和棋' },
  };

  function isOutcome(value) {
    return value === 'win' || value === 'lose' || value === 'draw';
  }

  /** winner 为 null 或 reason 为 draw 时判和棋（RULE-04） */
  function outcomeOf(winner, reason, myColor) {
    if (reason === 'draw' || winner === null || winner === undefined) return 'draw';
    return winner === myColor ? 'win' : 'lose';
  }

  function titleOf(outcome) {
    return TITLE[outcome] || TITLE.draw;
  }

  function reasonTextOf(reason, outcome) {
    if (reason === 'draw' || outcome === 'draw') return REASON_TEXT.draw.draw;
    var pair = REASON_TEXT[reason];
    if (pair) return pair[outcome] || pair.lose;
    return outcome === 'win' ? '对局结束，你获胜' : '对局结束，你落败';
  }

  /** 战绩增量行：`人机战绩 18 胜 10 负 2 和`；优先取分模式计数（STAT-01） */
  function statsLine(mode, stats) {
    if (!stats || typeof stats !== 'object') return '';
    var label = MODE_LABEL[mode];
    if (!label) return '';
    var source = stats.modes && stats.modes[mode] ? stats.modes[mode] : stats;
    var wins = Number(source.wins) || 0;
    var losses = Number(source.losses) || 0;
    var draws = Number(source.draws) || 0;
    return label + ' ' + wins + ' 胜 ' + losses + ' 负 ' + draws + ' 和';
  }

  /**
   * 创建结算浮层。
   * elements: { overlay, title, message, stats, primaryBtn, secondaryBtn }
   */
  function create(elements) {
    var els = elements || {};
    var handlers = { primary: null, secondary: null };
    var open = false;

    function hide() {
      open = false;
      handlers.primary = null;
      handlers.secondary = null;
      if (els.overlay) els.overlay.hidden = true;
    }

    function bind(button, key) {
      if (!button || typeof button.addEventListener !== 'function') return;
      button.addEventListener('click', function () {
        var fn = handlers[key];
        hide();
        if (fn) fn();
      });
    }

    bind(els.primaryBtn, 'primary');
    bind(els.secondaryBtn, 'secondary');

    /**
     * config: { outcome, reason, mode, stats, primaryText, secondaryText,
     *           hideSecondary, onPrimary, onSecondary }
     */
    function show(config) {
      var c = config || {};
      var outcome = isOutcome(c.outcome) ? c.outcome : outcomeOf(null, c.reason, null);

      if (els.title) {
        els.title.textContent = titleOf(outcome);
        els.title.dataset.state = outcome;
      }
      if (els.message) {
        var base = reasonTextOf(c.reason, outcome);
        els.message.textContent = c.detail ? base + ' · ' + c.detail : base;
      }
      if (els.stats) {
        var line = statsLine(c.mode, c.stats);
        els.stats.textContent = line;
        els.stats.hidden = !line;
      }
      if (els.primaryBtn) els.primaryBtn.textContent = c.primaryText || '再来一局';
      if (els.secondaryBtn) {
        els.secondaryBtn.textContent = c.secondaryText || '返回首页';
        els.secondaryBtn.hidden = !!c.hideSecondary;
      }

      handlers.primary = typeof c.onPrimary === 'function' ? c.onPrimary : null;
      handlers.secondary = typeof c.onSecondary === 'function' ? c.onSecondary : null;
      open = true;
      if (els.overlay) els.overlay.hidden = false;
      return outcome;
    }

    return {
      show: show,
      hide: hide,
      isOpen: function () {
        return open;
      },
    };
  }

  return {
    create: create,
    TITLE: TITLE,
    MODE_LABEL: MODE_LABEL,
    outcomeOf: outcomeOf,
    titleOf: titleOf,
    reasonTextOf: reasonTextOf,
    statsLine: statsLine,
  };
});
