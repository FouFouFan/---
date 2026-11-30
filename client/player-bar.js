// 对局头部玩家条（T5-2）：左己方、右对手，头像/昵称/执子颜色、当前回合高亮与 AI 思考态。
// 只做展示：不判定回合、不写棋盘数据；PvP 与人机共用同一实现。
// 双环境：Node require（可测）+ 浏览器 window.Gomoku.PlayerBar。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./assets/avatars.js'));
  } else {
    root.Gomoku = root.Gomoku || {};
    root.Gomoku.PlayerBar = factory(root.Gomoku.Avatars);
  }
})(typeof self !== 'undefined' ? self : this, function (Avatars) {
  'use strict';

  var AVATAR_SIZE = 40;
  var COLOR_TEXT = { black: '执黑', white: '执白' };
  var DEFAULT_NICKNAME = '棋手';

  function isColor(value) {
    return value === 'black' || value === 'white';
  }

  function opposite(color) {
    if (color === 'black') return 'white';
    if (color === 'white') return 'black';
    return null;
  }

  /** 统一裁剪一方资料，缺字段降级，禁止自定义头像以外的前缀 */
  function normalize(input, fallbackColor) {
    var info = input && typeof input === 'object' ? input : {};
    var nickname =
      typeof info.nickname === 'string' && info.nickname.trim() ? info.nickname.trim() : DEFAULT_NICKNAME;
    var avatarId = typeof info.avatarId === 'string' && info.avatarId ? info.avatarId : 'maple';
    var avatarDataUrl =
      typeof info.avatarDataUrl === 'string' && info.avatarDataUrl.indexOf('data:image/jpeg;base64,') === 0
        ? info.avatarDataUrl
        : null;
    var color = isColor(info.color) ? info.color : isColor(fallbackColor) ? fallbackColor : null;
    return { nickname: nickname, avatarId: avatarId, avatarDataUrl: avatarDataUrl, color: color };
  }

  /**
   * 创建玩家条。
   * elements: { root, selfCard, selfAvatar, selfName, selfColor, selfBadge,
   *             oppCard, oppAvatar, oppName, oppColor, oppBadge }
   */
  function create(elements) {
    var els = elements || {};
    var state = { selfColor: null, opponentColor: null, turn: null, thinking: false };

    function paintAvatar(node, player) {
      if (!node) return;
      if (player.avatarDataUrl && typeof document !== 'undefined' && document.createElement) {
        // 自定义头像只在本机显示（PROF-06）
        var img = document.createElement('img');
        img.src = player.avatarDataUrl;
        img.alt = '';
        node.innerHTML = '';
        node.appendChild(img);
        return;
      }
      node.innerHTML = Avatars.svg(player.avatarId, AVATAR_SIZE);
    }

    function paintCard(card, avatarEl, nameEl, colorEl, player) {
      if (nameEl) nameEl.textContent = player.nickname;
      if (colorEl) colorEl.textContent = COLOR_TEXT[player.color] || '';
      if (card) card.dataset.color = player.color || '';
      paintAvatar(avatarEl, player);
    }

    function setBadge(badge, active, text) {
      if (!badge) return;
      badge.hidden = !active;
      if (active) badge.textContent = text;
    }

    /** 按当前回合刷新高亮与徽标 */
    function applyTurn() {
      var turn = state.turn;
      var selfActive = !!turn && turn === state.selfColor;
      var oppActive = !!turn && turn === state.opponentColor;
      if (els.root) els.root.dataset.turn = turn || '';
      if (els.selfCard) els.selfCard.dataset.active = String(selfActive);
      if (els.oppCard) els.oppCard.dataset.active = String(oppActive);
      setBadge(els.selfBadge, selfActive, '落子中');
      setBadge(els.oppBadge, oppActive, state.thinking ? '思考中…' : '落子中');
    }

    /**
     * 展示双方资料并进入对局态。
     * players: { self: {nickname, avatarId, avatarDataUrl, color}, opponent: {...} }
     */
    function show(players) {
      var input = players || {};
      var self = normalize(input.self);
      var opponent = normalize(input.opponent, opposite(self.color));
      state.selfColor = self.color;
      state.opponentColor = opponent.color;
      state.turn = null;
      state.thinking = false;
      paintCard(els.selfCard, els.selfAvatar, els.selfName, els.selfColor, self);
      paintCard(els.oppCard, els.oppAvatar, els.oppName, els.oppColor, opponent);
      if (els.root) els.root.hidden = false;
      applyTurn();
      return { self: self, opponent: opponent };
    }

    /** 当前回合方（'black' | 'white' | null）；options.thinking 用于 AI 思考态 */
    function setTurn(color, options) {
      state.turn = isColor(color) ? color : null;
      state.thinking = !!(options && options.thinking) && state.turn === state.opponentColor;
      applyTurn();
    }

    /** 隐藏玩家条并清空回合态 */
    function hide() {
      state.turn = null;
      state.thinking = false;
      applyTurn();
      if (els.root) els.root.hidden = true;
    }

    return {
      show: show,
      hide: hide,
      setTurn: setTurn,
      getState: function () {
        return {
          selfColor: state.selfColor,
          opponentColor: state.opponentColor,
          turn: state.turn,
          thinking: state.thinking,
        };
      },
    };
  }

  return { create: create, COLOR_TEXT: COLOR_TEXT, DEFAULT_NICKNAME: DEFAULT_NICKNAME };
});
