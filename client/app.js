'use strict';

/**
 * 客户端入口（T2-7 拆分后）：连接、消息同步、计时、结算与页面状态。
 * 棋盘绘制、悬停预览、落子动画与点击上报由 board-view.js 负责。
 */

const SIZE = 15; // 15x15 棋盘
const DROP_DURATION = 300; // 落子动画时长（毫秒）

const gameInfoEl = document.getElementById('game-info');
const turnLabelEl = document.getElementById('turn-label');
const countdownEl = document.getElementById('countdown');
const matchOverlayEl = document.getElementById('match-overlay');
const opponentInfoEl = document.getElementById('opponent-info');
const opponentAvatarEl = document.getElementById('opponent-avatar');
const opponentNameEl = document.getElementById('opponent-name');
const opponentRoomEl = document.getElementById('opponent-room');
const resultOverlayEl = document.getElementById('result-overlay');
const resultTitleEl = document.getElementById('result-title');
const resultMessageEl = document.getElementById('result-message');
const resultButtonEl = document.getElementById('result-button');

// 本地棋盘：null 表示空，'black' / 'white' 表示棋子
const board = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));

let socket = null; // WebSocket 连接
let inGame = false; // 是否已进入对局
let myColor = null; // 自己执子颜色，由 match_success 下发
let currentRoomId = null; // 当前房间号（战绩幂等键与展示用）
let currentTurn = null; // 当前该谁落子，由 turn_start 下发
let pendingMove = null; // 已发送但未确认的落子，用于被拒绝时回滚
let gameFinished = false; // 对局是否已结束
let countdownTimer = null; // 倒计时刷新定时器
let turnDeadline = null; // 当前回合截止时间（服务端下发）
let searching = false; // 是否正在匹配队列中
let resigning = false; // 是否已发送认输、等待服务端结算（T5-4 / PVP-11）
let disconnectTimer = null; // 断线兜底回首页计时器（T5-5 / PVP-06）
let audioCtx = null; // 落子音效的 AudioContext（首次用户交互时初始化）

// 棋盘视图（T2-7）：渲染、悬停、动画与点击上报均由其负责
const boardView = window.Gomoku.BoardView.create(
  document.getElementById('board-canvas'),
  { size: SIZE }
);
boardView.setBoard(board);
boardView.onMove(handleMoveIntent);
window.Gomoku.boardView = boardView;
window.Gomoku.playDropSound = playDropSound;
window.Gomoku.ensureAudioCtx = ensureAudioCtx;

// 落子视觉层（T5-1 / NFR-08）：PvP 与 AI 共用同一套落子标记、动画、音效与输入锁
const moveRenderer = window.Gomoku.MoveRenderer.create({
  boardView,
  playSound: playDropSound,
});

// 对局头部玩家条（T5-2）：PvP 与人机共用同一实例
const playerBar = window.Gomoku.PlayerBar.create({
  root: document.getElementById('players-bar'),
  selfCard: document.getElementById('player-self'),
  selfAvatar: document.getElementById('player-self-avatar'),
  selfName: document.getElementById('player-self-name'),
  selfColor: document.getElementById('player-self-color'),
  selfBadge: document.getElementById('player-self-badge'),
  oppCard: document.getElementById('player-opponent'),
  oppAvatar: document.getElementById('player-opponent-avatar'),
  oppName: document.getElementById('player-opponent-name'),
  oppColor: document.getElementById('player-opponent-color'),
  oppBadge: document.getElementById('player-opponent-badge'),
});
window.Gomoku.playerBar = playerBar;

// 结算浮层（T5-3）：PvP 与人机共用；结果以服务端 game_over 为准（STAT-05）
const resultView = window.Gomoku.ResultView.create({
  overlay: resultOverlayEl,
  title: resultTitleEl,
  message: resultMessageEl,
  stats: document.getElementById('result-stats'),
  primaryBtn: resultButtonEl,
  secondaryBtn: document.getElementById('result-home-button'),
});
window.Gomoku.resultView = resultView;

// 对局操作区（T5-4）：退出对局入口，仅对局进行中显示
const gameActionsEl = document.getElementById('game-actions');
const exitGameBtn = document.getElementById('exit-game');

function setGameActionsVisible(visible) {
  if (gameActionsEl) gameActionsEl.hidden = !visible;
  if (!visible && exitGameBtn) {
    exitGameBtn.disabled = false;
    exitGameBtn.textContent = '退出对局';
  }
}
window.Gomoku.setGameActionsVisible = setGameActionsVisible;

const LEAVE_CONFIRM_TEXT = '离开将结束当前对局，并视为认输（对手获胜）。确定继续吗？';
const RESIGN_CONFIRM_TEXT = '退出将判负，对手直接获胜。确定退出吗？';
const DISCONNECT_FALLBACK_MS = 10000; // 断线后等待 game_over 的兜底时限（PVP-06）
const reduceMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
const soundToggleEl = document.getElementById('sound-toggle');
const soundStateEl = document.getElementById('sound-toggle-state');

// 音效与动效偏好（SET-01/02）
let soundEnabled = window.Gomoku.SettingsStore.get().soundEnabled;
let dropDuration = reduceMotionMedia.matches ? 0 : DROP_DURATION;
boardView.setDropDuration(dropDuration);

/**
 * 初始化并恢复 AudioContext。
 * 必须在用户交互（点击）中调用，以兼容移动端自动播放策略。
 */
function ensureAudioCtx() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

/**
 * 落子音效：用 Web Audio API 合成，不依赖外部音频文件。
 * 黑子 400Hz、白子 500Hz，正弦波快速衰减约 100ms。
 */
function playDropSound(color) {
  if (!soundEnabled) return; // SET-01：关闭后落子无声音

  const ctx = ensureAudioCtx();
  if (!ctx) return;

  const freq = color === 'black' ? 400 : 500;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.value = freq;

  const t = ctx.currentTime;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.3, t + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);

  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.12);
}

/**
 * 棋盘点击上报（由 board-view 在空位点击时回调）。
 * 仅在自己回合处理，先本地反馈，最终以服务端广播为准。
 */
function handleMoveIntent(cellPoint) {
  const { row, col } = cellPoint;
  if (!inGame || gameFinished) return;
  if (currentTurn !== myColor) return;
  if (board[row][col] !== null) return;

  ensureAudioCtx(); // 首次用户交互时解锁音频

  board[row][col] = myColor;
  moveRenderer.apply(row, col, myColor);

  pendingMove = { row, col };
  currentTurn = null; // 等待服务端 turn_start，避免同回合重复落子
  updateTurnLabel();
  sendMessage({ type: 'move', row, col });
}

/**
 * WebSocket 连接：建立与游戏服务端的连接并展示连接状态。
 * 地址解析（T4-8 / PVP-07）：?server= > localStorage > 同主机 > localhost。
 * 非法地址被拒绝并回退，失败提示中包含实际尝试的地址。
 */
const serverConfig = window.Gomoku.SettingsStore.resolveServerUrl({
  search: window.location.search,
  hostname: window.location.hostname,
  protocol: window.location.protocol,
  stored: window.Gomoku.SettingsStore.getServerUrl(),
});

const WS_URL = serverConfig.url;

const statusEl = document.getElementById('connection-status');

// 非法 ?server= 已回退：记录并提示实际使用的地址（PVP-07）
if (serverConfig.notice) {
  console.warn('[ws]', serverConfig.notice);
  statusEl.textContent = '地址无效，已回退';
  statusEl.dataset.state = 'offline';
  statusEl.title = serverConfig.notice;
}

/**
 * @param {string} text 状态文案
 * @param {'connecting'|'online'|'offline'} state 状态样式
 */
function setStatus(text, state) {
  statusEl.textContent = text;
  statusEl.dataset.state = state;
}

/** 音效开关外观：与 SettingsStore 保持一致（SET-01） */
function renderSoundToggle() {
  soundToggleEl.setAttribute('aria-pressed', String(soundEnabled));
  soundToggleEl.dataset.state = soundEnabled ? 'on' : 'off';
  soundStateEl.textContent = soundEnabled ? '开' : '关';
}

function applySettings(settings) {
  soundEnabled = settings.soundEnabled !== false;
  renderSoundToggle();
}

soundToggleEl.addEventListener('click', () => {
  applySettings(window.Gomoku.SettingsStore.update({ soundEnabled: !soundEnabled }));
  if (soundEnabled) playDropSound('black'); // 开启时试听一声
});

// 订阅设置，刷新后恢复；跨标签页修改也即时同步
window.Gomoku.SettingsStore.subscribe(applySettings);
applySettings(window.Gomoku.SettingsStore.get());

/** 跟随系统动效偏好：关闭下落动画并结束进行中的动画（SET-02） */
function applyMotionPreference() {
  dropDuration = reduceMotionMedia.matches ? 0 : DROP_DURATION;
  boardView.setDropDuration(dropDuration);
  if (dropDuration === 0) boardView.render();
}

if (reduceMotionMedia.addEventListener) {
  reduceMotionMedia.addEventListener('change', applyMotionPreference);
}

/** 发送 JSON 消息；未连接时丢弃，序列化/发送异常仅记录错误 */
function sendMessage(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    console.warn('[ws] not connected, message dropped:', message);
    return;
  }
  try {
    socket.send(JSON.stringify(message));
  } catch (error) {
    console.error('[ws] send failed:', error, message);
  }
}

/** 把剩余毫秒格式化为 m:ss */
function formatDuration(ms) {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** 刷新剩余时间显示（以服务端下发的截止时间为准） */
function tickCountdown() {
  if (turnDeadline === null) return;

  const remaining = Math.max(0, turnDeadline - Date.now());
  countdownEl.textContent = formatDuration(remaining);
  countdownEl.dataset.state = remaining <= 30000 ? 'low' : 'normal';
}

/** 开始（或重置）本回合倒计时 */
function startCountdown(deadline) {
  turnDeadline = deadline;
  if (countdownTimer) clearInterval(countdownTimer);

  tickCountdown();
  countdownTimer = setInterval(tickCountdown, 200);
}

/** 停止倒计时 */
function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  turnDeadline = null;
}

/** 棋盘交互只在己方回合开启（含悬停预览） */
function syncBoardInteraction() {
  const myTurn = inGame && !gameFinished && currentTurn === myColor;
  moveRenderer.setInput(myTurn, myColor);
}

/** 更新回合提示文字 */
function updateTurnLabel() {
  if (gameFinished) {
    turnLabelEl.textContent = '对局已结束';
  } else if (!inGame) {
    turnLabelEl.textContent = '等待开局…';
  } else if (currentTurn === myColor) {
    turnLabelEl.textContent = '轮到你落子';
  } else if (currentTurn) {
    turnLabelEl.textContent = '等待对手落子';
  } else if (pendingMove) {
    turnLabelEl.textContent = '等待服务端确认…';
  } else {
    turnLabelEl.textContent = '等待开局…';
  }

  // 回合指示圆点跟随当前落子方颜色
  gameInfoEl.dataset.turn = inGame && currentTurn ? currentTurn : '';
  syncBoardInteraction();
}

/** 仅在有效对局中启用路由离开守卫，终局后立即解除。 */
function syncLeaveGuard() {
  const router = window.Gomoku && window.Gomoku.router;
  if (router) router.setLeaveGuard(inGame && !gameFinished ? confirmLeaveGame : null);
}

/** 路由/后退确认：确认后发送认输（PVP-11），由服务端广播结算，不直接断开连接。 */
function confirmLeaveGame() {
  if (!inGame || gameFinished) return true;
  if (!window.confirm(LEAVE_CONFIRM_TEXT)) return false;

  // 已在退出流程中则不重复发送；连接断开时仅本地结束
  if (!resigning && socket && socket.readyState === WebSocket.OPEN) {
    resigning = true;
    sendMessage({ type: 'resign' });
  }
  inGame = false;
  gameFinished = true;
  searching = false;
  currentTurn = null;
  pendingMove = null;
  clearDisconnectFallback();
  boardView.clearMotion();
  playerBar.hide();
  setGameActionsVisible(false);
  stopCountdown();
  updateTurnLabel();
  syncLeaveGuard();
  return true;
}

/** 刷新/关页提示；只有用户确认离开并由浏览器卸载后，连接才会断开。 */
function handleBeforeUnload(event) {
  if (!inGame || gameFinished) return;
  event.preventDefault();
  event.returnValue = '';
}

window.addEventListener('beforeunload', handleBeforeUnload);

/**
 * 处理服务端消息：同步对局状态。
 */
function handleGameMessage(message) {
  switch (message.type) {
    case 'match_success':
      inGame = true;
      gameFinished = false;
      searching = false;
      clearDisconnectFallback();
      myColor = message.color;
      currentRoomId = typeof message.roomId === 'string' ? message.roomId : null;
      currentTurn = null;
      pendingMove = null;
      stopCountdown();
      matchView.showFound();
      hideResultPanel();
      gameInfoEl.hidden = false;
      renderOpponent(message.opponent, message.roomId);
      // 玩家条：左己方（含自定义头像）、右对手，颜色互补
      const selfProfile = window.Gomoku.ProfileStore.get();
      const opponentInfo = message.opponent && typeof message.opponent === 'object' ? message.opponent : {};
      playerBar.show({
        self: {
          nickname: selfProfile.nickname,
          avatarId: selfProfile.avatarId,
          avatarDataUrl: selfProfile.avatarDataUrl,
          color: message.color,
        },
        opponent: {
          nickname: typeof opponentInfo.nickname === 'string' ? opponentInfo.nickname : '对手',
          avatarId: typeof opponentInfo.avatarId === 'string' ? opponentInfo.avatarId : 'maple',
        },
      });
      playerBar.setTurn(null);
      resigning = false;
      setGameActionsVisible(true);
      countdownEl.textContent = '5:00';
      countdownEl.dataset.state = 'normal';
      for (const row of board) row.fill(null);
      boardView.reset();
      updateTurnLabel();
      syncLeaveGuard();
      break;

    case 'match_waiting':
      searching = true;
      clearDisconnectFallback();
      opponentInfoEl.hidden = true; // 新一轮排队，隐藏上一局对手信息
      playerBar.hide();
      setGameActionsVisible(false);
      matchView.showWaiting();
      break;

    case 'match_cancelled':
      searching = false;
      playerBar.hide();
      setGameActionsVisible(false);
      matchView.hide();
      window.Gomoku.router.navigate('home');
      break;

    case 'turn_start': {
      currentTurn = message.color;
      playerBar.setTurn(message.color);
      const deadline =
        typeof message.deadline === 'number' ? message.deadline : Date.now() + (message.remainingMs || 0);
      startCountdown(deadline);
      updateTurnLabel();
      break;
    }

    case 'move':
      applyMove(message.row, message.col, message.color);
      break;

    case 'move_rejected':
      rollbackPendingMove();
      console.warn('[game] move rejected:', message.reason, message.message);
      if (message.reason === 'occupied' || message.reason === 'out_of_range') {
        // 落子未被接受，仍是我方回合，允许重新选择落点
        currentTurn = myColor;
      }
      break;

    case 'opponent_disconnected':
      // PVP-06：对方断线，先锁盘提示，等服务端 game_over；超时兜底回首页
      if (!inGame || gameFinished) break;
      lockBoardOnDisconnect('对手已断线，等待结算…');
      armDisconnectFallback();
      break;

    case 'game_over':
      clearDisconnectFallback();
      gameFinished = true;
      inGame = false;
      currentTurn = null;
      resigning = false;
      playerBar.setTurn(null);
      setGameActionsVisible(false);
      stopCountdown();
      boardView.clearMotion();
      updateTurnLabel();
      syncLeaveGuard();
      showResultPanel(message.winner, message.reason);
      console.log('[game] over:', message.winner, message.reason);
      break;

    default:
      break;
  }
}

/** 应用服务端广播的落子（服务端为权威状态） */
function applyMove(row, col, color) {
  const isOwnEcho =
    pendingMove && pendingMove.row === row && pendingMove.col === col;
  board[row][col] = color;
  if (isOwnEcho) {
    // 自己落子的服务端回显：点击时已播放过动画与音效，不再重复
    pendingMove = null;
    moveRenderer.apply(row, col, color, { animate: false, sound: false });
  } else {
    // 对手落子：播放落子动画与音效
    moveRenderer.apply(row, col, color);
  }
}

/** 落子被服务端拒绝时，撤销本地先行绘制的棋子 */
function rollbackPendingMove() {
  if (!pendingMove) return;
  board[pendingMove.row][pendingMove.col] = null;
  pendingMove = null;
  moveRenderer.clearLast();
}

/** 本机档案用于匹配（仅发三个白名单字段，自定义头像不走协议） */
function matchProfile() {
  const profile = window.Gomoku.ProfileStore.get();
  return { playerId: profile.playerId, nickname: profile.nickname, avatarId: profile.avatarId };
}

/** 对手信息（T4-9 / PVP-04）：缺字段降级「对手」，头像非法回退默认 */
function renderOpponent(opponent, roomId) {
  const info = opponent && typeof opponent === 'object' ? opponent : {};
  const nickname = typeof info.nickname === 'string' && info.nickname.trim() ? info.nickname.trim() : '对手';
  const avatarId = typeof info.avatarId === 'string' ? info.avatarId : 'maple';

  opponentNameEl.textContent = nickname;
  opponentAvatarEl.innerHTML = window.Gomoku.Avatars.svg(avatarId, 22);
  opponentRoomEl.textContent = roomId ? '房间 ' + roomId : '';
  opponentInfoEl.hidden = false;
}

/** 匹配视图（T4-7）：等待时长、取消、重试与断线提示 */
const matchView = window.Gomoku.MatchView.create({
  root: matchOverlayEl,
  onStart: startMatch,
  onCancel: cancelMatch,
  onRetry: () => {
    ensureAudioCtx();
    connect();
  },
  onHome: () => {
    searching = false;
    matchView.hide();
    window.Gomoku.router.navigate('home');
  },
});

/** 开始匹配：未连接则先连接，连上后自动入队 */
function startMatch() {
  ensureAudioCtx(); // 首次用户交互时解锁音频上下文
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    searching = true;
    matchView.showConnecting();
    connect();
    return;
  }

  searching = true;
  matchView.showWaiting();
  sendMessage({ type: 'match_request', profile: matchProfile() });
}

/** 取消匹配：队列中则发 match_cancel，否则直接回首页（PVP-02） */
function cancelMatch() {
  if (socket && socket.readyState === WebSocket.OPEN && searching) {
    matchView.showCancelling();
    sendMessage({ type: 'match_cancel' });
    return;
  }
  searching = false;
  matchView.hide();
  window.Gomoku.router.navigate('home');
}

/** 棋盘上现有棋子数，用于战绩回合数 */
function countStones() {
  let total = 0;
  for (const row of board) {
    for (const cell of row) {
      if (cell) total += 1;
    }
  }
  return total;
}

/**
 * 显示对局结果弹窗（T5-3）：以服务端下发的 winner/reason 为准，
 * 先按房间号幂等记账，再展示原因文案与战绩增量。
 */
function showResultPanel(winner, reason) {
  const outcome = window.Gomoku.ResultView.outcomeOf(winner, reason, myColor);
  let stats = null;
  if (myColor) {
    stats = window.Gomoku.StatsStore.record({
      id: 'pvp-' + (currentRoomId || Date.now()),
      mode: 'pvp',
      color: myColor,
      turns: countStones(),
      // StatsStore 的结果枚举是 win/loss/draw，ResultView 用的是 win/lose/draw
      result: outcome === 'lose' ? 'loss' : outcome,
    });
  }

  // 已离开棋盘视图（如路由确认退出）：只记账，不弹浮层
  const router = window.Gomoku.router;
  if (router && router.currentName() !== 'match') return;

  resultView.show({
    outcome,
    reason,
    mode: 'pvp',
    stats,
    primaryText: '再来一局',
    secondaryText: '返回首页',
    onPrimary() {
      // PvP 再来一局：回到匹配入口重新排队
      matchView.showReady();
    },
    onSecondary() {
      window.Gomoku.router.navigate('home');
    },
  });
}

/** 隐藏对局结果弹窗 */
function hideResultPanel() {
  resultView.hide();
}

/** 清除断线兜底计时（收到结算或开始新会话时） */
function clearDisconnectFallback() {
  if (disconnectTimer) {
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
  }
}

/**
 * PVP-06：断线后先锁盘提示，等待服务端 game_over；
 * 10 秒内仍无结算则兜底回首页，避免停留在死局。
 */
function armDisconnectFallback() {
  clearDisconnectFallback();
  disconnectTimer = setTimeout(() => {
    disconnectTimer = null;
    inGame = false;
    searching = false;
    hideResultPanel();
    playerBar.hide();
    setGameActionsVisible(false);
    syncLeaveGuard();
    if (window.Gomoku.router) window.Gomoku.router.navigate('home');
  }, DISCONNECT_FALLBACK_MS);
}

/** 断线时统一锁盘与提示 */
function lockBoardOnDisconnect(tip) {
  currentTurn = null;
  pendingMove = null;
  stopCountdown();
  moveRenderer.setInput(false, myColor);
  boardView.clearMotion();
  turnLabelEl.textContent = tip;
  gameInfoEl.dataset.turn = '';
  playerBar.setTurn(null);
  setGameActionsVisible(false);
}

/**
 * 联机退出对局（T5-4 / PVP-11）：确认后发送 resign，等待服务端 game_over 结算。
 * 连接已断开时直接回到匹配入口，不计战绩。
 */
function requestResign() {
  if (!inGame || gameFinished || resigning) return;
  if (!window.confirm(RESIGN_CONFIRM_TEXT)) return;

  if (!socket || socket.readyState !== WebSocket.OPEN) {
    inGame = false;
    gameFinished = true;
    setGameActionsVisible(false);
    matchView.showReady();
    return;
  }

  resigning = true;
  exitGameBtn.disabled = true;
  exitGameBtn.textContent = '正在退出…';
  // 立刻锁住棋盘，避免等待结算期间继续落子
  currentTurn = null;
  moveRenderer.setInput(false, myColor);
  turnLabelEl.textContent = '等待结算…';
  gameInfoEl.dataset.turn = '';
  sendMessage({ type: 'resign' });
}

// 退出按钮：人机局交给 ai-game，联机局发送认输
exitGameBtn.addEventListener('click', () => {
  const router = window.Gomoku.router;
  if (router && router.currentName() === 'game' && window.Gomoku.aiGame) {
    window.Gomoku.aiGame.requestExit();
    return;
  }
  requestResign();
});

function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }

  // 启动及重试均只更新状态，不弹 alert，也不自动循环重连（自动恢复由 T5-5 交付）。
  setStatus('连接中…', 'connecting');
  if (!inGame && !searching) matchView.showConnecting();
  const ws = new WebSocket(WS_URL);
  socket = ws;

  ws.addEventListener('open', () => {
    if (socket !== ws) return;
    console.log('[ws] connected:', WS_URL);
    setStatus('已连接', 'online');
    if (searching) {
      matchView.showWaiting();
      sendMessage({ type: 'match_request', profile: matchProfile() });
    } else if (!inGame) {
      matchView.showReady();
    }
  });

  ws.addEventListener('close', () => {
    if (socket !== ws) return;
    console.log('[ws] disconnected');
    clearDisconnectFallback();
    socket = null;
    setStatus('已断开', 'offline');
    searching = false;
    opponentInfoEl.hidden = true;
    if (inGame && !gameFinished) {
      // PVP-06：本端断线，立即锁盘提示，10 秒内无结算则兜底回首页
      gameFinished = true;
      lockBoardOnDisconnect('连接中断，本局结束');
      armDisconnectFallback();
    } else {
      if (inGame) playerBar.setTurn(null);
      else playerBar.hide();
      setGameActionsVisible(false);
      if (!inGame) {
        matchView.showFailed('无法连接 ' + WS_URL + '，可重试连接；人机模式不受影响');
      }
    }
  });

  ws.addEventListener('error', () => {
    if (socket !== ws) return;
    console.error('[ws] connection error:', WS_URL);
    setStatus('连接失败', 'offline');
  });

  ws.addEventListener('message', (event) => {
    if (socket !== ws) return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      console.warn('[ws] invalid message:', event.data);
      return;
    }
    console.log('[ws] message:', message);
    handleGameMessage(message);
  });
}

boardView.render();
connect();

/** 从人机对局返回联机页时，恢复 PvP 的棋盘引用与点击回调（T3-6） */
function activatePvpBoard() {
  boardView.setBoard(board);
  boardView.onMove(handleMoveIntent);
  const roundTimeEl = document.getElementById('round-time');
  if (roundTimeEl) roundTimeEl.hidden = true;
  countdownEl.title = '回合剩余时间';
  updateTurnLabel();
  moveRenderer.render();
}
window.Gomoku.activatePvpBoard = activatePvpBoard;
