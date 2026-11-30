// T5-1 落子视觉层（NFR-08）：PvP 与 AI 共用的标记、动画、音效与输入锁。
const test = require('node:test');
const assert = require('node:assert/strict');
const MoveRenderer = require('../client/move-renderer.js');

/** 记录调用顺序的棋盘视图替身 */
function makeBoardView() {
  const calls = [];
  return {
    calls,
    setLastMove(cell) { calls.push(['setLastMove', cell]); },
    animateMove(row, col, color) { calls.push(['animateMove', row, col, color]); },
    render() { calls.push(['render']); },
    reset() { calls.push(['reset']); },
    setInteractive(flag) { calls.push(['setInteractive', flag]); },
    setHoverEnabled(flag) { calls.push(['setHoverEnabled', flag]); },
    setHoverColor(color) { calls.push(['setHoverColor', color]); },
  };
}

test('apply 默认：先标记落点再播动画，只走一条绘制路径', () => {
  const boardView = makeBoardView();
  const sounds = [];
  const renderer = MoveRenderer.create({
    boardView,
    playSound(color) { sounds.push(color); },
  });

  renderer.apply(3, 4, 'black');

  assert.deepEqual(boardView.calls, [
    ['setLastMove', { row: 3, col: 4 }],
    ['animateMove', 3, 4, 'black'],
  ]);
  assert.deepEqual(sounds, ['black']);
});

test('服务端回显：animate/sound 关闭时只标记并重绘一次', () => {
  const boardView = makeBoardView();
  const sounds = [];
  const renderer = MoveRenderer.create({
    boardView,
    playSound(color) { sounds.push(color); },
  });

  renderer.apply(7, 7, 'white', { animate: false, sound: false });

  assert.deepEqual(boardView.calls, [
    ['setLastMove', { row: 7, col: 7 }],
    ['render'],
  ]);
  assert.deepEqual(sounds, []);
});

test('clearLast：清掉落子标记后重绘（回滚由数据层先完成）', () => {
  const boardView = makeBoardView();
  const renderer = MoveRenderer.create({ boardView });

  renderer.clearLast();

  assert.deepEqual(boardView.calls, [['setLastMove', null], ['render']]);
});

test('reset 与 render 委托棋盘视图，音效缺省不报错', () => {
  const boardView = makeBoardView();
  const renderer = MoveRenderer.create({ boardView });

  renderer.reset();
  renderer.render();
  renderer.apply(0, 0, 'black'); // 未注入 playSound 时静默跳过

  assert.deepEqual(boardView.calls, [
    ['reset'],
    ['render'],
    ['setLastMove', { row: 0, col: 0 }],
    ['animateMove', 0, 0, 'black'],
  ]);
});

test('setInput：交互与悬停同步，锁定时收起悬停预览', () => {
  const boardView = makeBoardView();
  const renderer = MoveRenderer.create({ boardView });

  renderer.setInput(true, 'white');
  renderer.setInput(false);

  assert.deepEqual(boardView.calls, [
    ['setInteractive', true],
    ['setHoverEnabled', true],
    ['setHoverColor', 'white'],
    ['setInteractive', false],
    ['setHoverEnabled', false],
    ['setHoverColor', null],
  ]);
});
