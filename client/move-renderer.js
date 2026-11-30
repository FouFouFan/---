// 落子视觉层（T5-1 / NFR-08）：PvP 与人机共用同一套落子呈现，避免重复绘制逻辑。
// 只负责「看起来发生了一手」：最后落子标记、下落动画、音效与重绘；
// 不写棋盘数据、不判胜负、不处理回滚（回滚由调用方的棋盘数据决定，再调用 clearLast）。
// 双环境：Node require（可测）+ 浏览器 window.Gomoku.MoveRenderer。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Gomoku = root.Gomoku || {};
    root.Gomoku.MoveRenderer = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * 创建落子渲染器。
   * deps: { boardView, playSound? }
   */
  function create(deps) {
    var boardView = deps.boardView;
    var playSound = deps.playSound || function () {};

    /**
     * 呈现一手落子。
     * options.animate === false 时直接重绘（服务端回显，点击时已播过动画）；
     * options.sound === false 时静音（同样用于回显，避免重复音效）。
     * 动画开启时由 board-view 逐帧重绘，此处不再额外 render，保证一次落子只有一条绘制路径。
     */
    function apply(row, col, color, options) {
      var opts = options || {};
      boardView.setLastMove({ row: row, col: col });
      if (opts.animate === false) boardView.render();
      else boardView.animateMove(row, col, color);
      if (opts.sound !== false) playSound(color);
    }

    /** 撤销一手：清掉最后落子标记并重绘（棋子数据由调用方先回滚） */
    function clearLast() {
      boardView.setLastMove(null);
      boardView.render();
    }

    /** 新对局：清空棋盘视觉状态（棋子、最后落子、进行中的动画与悬停） */
    function reset() {
      boardView.reset();
    }

    /** 输入锁与悬停预览：可交互时按当前执子颜色预览，锁定时一并收起悬停 */
    function setInput(enabled, color) {
      boardView.setInteractive(!!enabled);
      boardView.setHoverEnabled(!!enabled);
      boardView.setHoverColor(color || null);
    }

    return {
      apply: apply,
      clearLast: clearLast,
      reset: reset,
      setInput: setInput,
      render: function () {
        boardView.render();
      },
    };
  }

  return { create: create };
});
