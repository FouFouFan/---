// T5-3 结算浮层（STAT-05 / RULE-04）：结果映射、原因文案、战绩增量与按钮分发。
const test = require('node:test');
const assert = require('node:assert/strict');
const ResultView = require('../client/result-view.js');

function el() {
  const listeners = {};
  return {
    hidden: true,
    textContent: '',
    dataset: {},
    addEventListener(type, fn) { listeners[type] = fn; },
    click() { if (listeners.click) listeners.click(); },
  };
}

function makeElements() {
  return {
    overlay: el(),
    title: el(),
    message: el(),
    stats: el(),
    primaryBtn: el(),
    secondaryBtn: el(),
  };
}

test('outcomeOf：draw/null winner 判和，其余按 winner 与己方颜色比较', () => {
  assert.equal(ResultView.outcomeOf(null, 'draw', 'black'), 'draw');
  assert.equal(ResultView.outcomeOf(null, 'timeout', 'black'), 'draw');
  assert.equal(ResultView.outcomeOf('black', 'win', 'black'), 'win');
  assert.equal(ResultView.outcomeOf('white', 'win', 'black'), 'lose');
  assert.equal(ResultView.outcomeOf('white', 'disconnect', 'black'), 'lose');
});

test('RULE-04：五种结果原因均有对应文案', () => {
  assert.equal(ResultView.reasonTextOf('win', 'win'), '你率先连成五子');
  assert.equal(ResultView.reasonTextOf('win', 'lose'), '对手率先连成五子');
  assert.equal(ResultView.reasonTextOf('timeout', 'win'), '对手超时未落子');
  assert.equal(ResultView.reasonTextOf('timeout', 'lose'), '你超时未落子');
  assert.equal(ResultView.reasonTextOf('disconnect', 'win'), '对手断线');
  assert.equal(ResultView.reasonTextOf('disconnect', 'lose'), '连接断开');
  assert.equal(ResultView.reasonTextOf('resign', 'win'), '对手认输');
  assert.equal(ResultView.reasonTextOf('resign', 'lose'), '你已认输');
  assert.equal(ResultView.reasonTextOf('draw', 'draw'), '棋盘已满，双方和棋');
  // 未知原因兜底
  assert.equal(ResultView.reasonTextOf('unknown', 'win'), '对局结束，你获胜');
  assert.equal(ResultView.reasonTextOf('unknown', 'lose'), '对局结束，你落败');
});

test('titleOf 与 statsLine：标题状态色、模式战绩文案', () => {
  assert.equal(ResultView.titleOf('win'), '你赢了');
  assert.equal(ResultView.titleOf('lose'), '你输了');
  assert.equal(ResultView.titleOf('draw'), '和棋');
  assert.equal(ResultView.statsLine('pvp', { wins: 3, losses: 1, draws: 2 }), '联机战绩 3 胜 1 负 2 和');
  assert.equal(ResultView.statsLine('ai', { wins: 18, losses: 10, draws: 2 }), '人机战绩 18 胜 10 负 2 和');
  // STAT-01：有分模式计数时优先取对应模式
  assert.equal(
    ResultView.statsLine('pvp', {
      wins: 9, losses: 9, draws: 9,
      modes: { pvp: { wins: 1, losses: 0, draws: 0 }, ai: { wins: 8, losses: 9, draws: 9 } },
    }),
    '联机战绩 1 胜 0 负 0 和'
  );
  assert.equal(ResultView.statsLine('pvp', null), '');
  assert.equal(ResultView.statsLine('other', { wins: 1 }), '');
});

test('show 写入标题/原因/战绩并展开；点击按钮先收起再回调', () => {
  const els = makeElements();
  const view = ResultView.create(els);
  let primary = 0;
  let secondary = 0;

  view.show({
    outcome: 'win',
    reason: 'timeout',
    mode: 'pvp',
    stats: { wins: 3, losses: 1, draws: 2 },
    onPrimary() { primary += 1; },
    onSecondary() { secondary += 1; },
  });

  assert.equal(els.overlay.hidden, false);
  assert.equal(view.isOpen(), true);
  assert.equal(els.title.textContent, '你赢了');
  assert.equal(els.title.dataset.state, 'win');
  assert.equal(els.message.textContent, '对手超时未落子');
  assert.equal(els.stats.textContent, '联机战绩 3 胜 1 负 2 和');
  assert.equal(els.stats.hidden, false);
  assert.equal(els.primaryBtn.textContent, '再来一局');
  assert.equal(els.secondaryBtn.textContent, '返回首页');
  assert.equal(els.secondaryBtn.hidden, false);

  els.primaryBtn.click();
  assert.equal(primary, 1);
  assert.equal(els.overlay.hidden, true);
  assert.equal(view.isOpen(), false);

  // 收起后旧的 secondary 回调已清除，重新展示后再点击
  view.show({ outcome: 'win', reason: 'win', mode: 'pvp', onSecondary() { secondary += 1; } });
  els.secondaryBtn.click();
  assert.equal(secondary, 1);
  assert.equal(els.overlay.hidden, true);
});

test('和棋与缺省战绩：标题棕色、无战绩行；hide 收起浮层', () => {
  const els = makeElements();
  const view = ResultView.create(els);

  view.show({ outcome: 'draw', reason: 'draw', mode: 'ai' });

  assert.equal(els.title.textContent, '和棋');
  assert.equal(els.title.dataset.state, 'draw');
  assert.equal(els.message.textContent, '棋盘已满，双方和棋');
  assert.equal(els.stats.hidden, true);
  assert.equal(els.stats.textContent, '');

  view.hide();
  assert.equal(els.overlay.hidden, true);
  assert.equal(view.isOpen(), false);
});

test('create 缺元素时不抛错，show 可安全调用', () => {
  const view = ResultView.create({});
  assert.doesNotThrow(() => view.show({ outcome: 'lose', reason: 'win' }));
  assert.doesNotThrow(() => view.hide());
});
