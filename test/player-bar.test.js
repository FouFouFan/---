// T5-2 对局头部玩家条：双方资料、回合高亮、AI 思考态与降级。
const test = require('node:test');
const assert = require('node:assert/strict');
const PlayerBar = require('../client/player-bar.js');

function el() {
  return { hidden: false, textContent: '', innerHTML: '', dataset: {} };
}

function makeElements() {
  return {
    root: el(),
    selfCard: el(),
    selfAvatar: el(),
    selfName: el(),
    selfColor: el(),
    selfBadge: el(),
    oppCard: el(),
    oppAvatar: el(),
    oppName: el(),
    oppColor: el(),
    oppBadge: el(),
  };
}

const SELF = { nickname: '枫客-4hj0', avatarId: 'moon', color: 'black' };
const OPPONENT = { nickname: '枫间 AI', avatarId: 'maple' };

test('show 渲染双方昵称、执子颜色与头像并显示玩家条', () => {
  const els = makeElements();
  const bar = PlayerBar.create(els);

  bar.show({ self: SELF, opponent: OPPONENT });

  assert.equal(els.root.hidden, false);
  assert.equal(els.selfName.textContent, '枫客-4hj0');
  assert.equal(els.selfColor.textContent, '执黑');
  assert.equal(els.selfCard.dataset.color, 'black');
  assert.equal(els.oppName.textContent, '枫间 AI');
  assert.equal(els.oppColor.textContent, '执白'); // 对手颜色自动互补
  assert.match(els.selfAvatar.innerHTML, /<svg/);
  assert.match(els.oppAvatar.innerHTML, /<svg/);
  assert.equal(els.selfBadge.hidden, true);
  assert.equal(els.oppBadge.hidden, true);
});

test('setTurn 高亮当前回合方并显示「落子中」徽标', () => {
  const els = makeElements();
  const bar = PlayerBar.create(els);
  bar.show({ self: SELF, opponent: OPPONENT });

  bar.setTurn('black');

  assert.equal(els.selfCard.dataset.active, 'true');
  assert.equal(els.oppCard.dataset.active, 'false');
  assert.equal(els.selfBadge.hidden, false);
  assert.equal(els.selfBadge.textContent, '落子中');
  assert.equal(els.oppBadge.hidden, true);
  assert.equal(els.root.dataset.turn, 'black');
});

test('AI 思考态：对手回合徽标显示「思考中…」', () => {
  const els = makeElements();
  const bar = PlayerBar.create(els);
  bar.show({ self: SELF, opponent: OPPONENT });

  bar.setTurn('white', { thinking: true });

  assert.equal(els.oppCard.dataset.active, 'true');
  assert.equal(els.oppBadge.hidden, false);
  assert.equal(els.oppBadge.textContent, '思考中…');
  assert.equal(els.selfBadge.hidden, true);
  assert.equal(bar.getState().thinking, true);
});

test('setTurn(null) 清除双方高亮与徽标；hide 隐藏玩家条', () => {
  const els = makeElements();
  const bar = PlayerBar.create(els);
  bar.show({ self: SELF, opponent: OPPONENT });
  bar.setTurn('black');

  bar.setTurn(null);
  assert.equal(els.selfCard.dataset.active, 'false');
  assert.equal(els.selfBadge.hidden, true);
  assert.equal(els.root.dataset.turn, '');

  bar.hide();
  assert.equal(els.root.hidden, true);
  assert.equal(bar.getState().turn, null);
});

test('缺字段降级：昵称回退「棋手」，非法颜色与头像走默认', () => {
  const els = makeElements();
  const bar = PlayerBar.create(els);

  bar.show({ self: { nickname: '   ', color: 'red' }, opponent: {} });

  assert.equal(els.selfName.textContent, '棋手');
  assert.equal(els.oppName.textContent, '棋手');
  assert.equal(els.selfColor.textContent, '');
  assert.equal(els.selfCard.dataset.color, '');
  assert.match(els.oppAvatar.innerHTML, /<svg/); // 非法/缺失头像回退预设
  assert.equal(PlayerBar.COLOR_TEXT.white, '执白');
});
