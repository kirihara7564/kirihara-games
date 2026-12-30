/*
 * VELVET ROYAL - online play client (Phase 2).
 * Server-authoritative: this client only renders snapshots from the
 * server and sends action intents. Other players' hole cards are never
 * sent to this device until showdown.
 */
(function () {
  'use strict';
  var E = window.VelvetEngine, CPU = window.VelvetCPU, Scene = window.VelvetScene;
  var $ = function (id) { return document.getElementById(id); };
  var fmt = function (n) { return Math.round(n).toLocaleString('ja-JP'); };
  var STREET_NAMES = { preflop: 'プリフロップ', flop: 'フロップ', turn: 'ターン', river: 'リバー' };

  function loadSave() {
    try {
      var raw = localStorage.getItem('velvetRoyal.v1');
      if (raw) return JSON.parse(raw);
    } catch (err) {}
    return { settings: { name: 'あなた', avatar: 0, guide: true, sound: true } };
  }
  function mySettings() {
    var s = loadSave().settings || {};
    return {
      name: s.name || 'あなた',
      avatar: s.avatar || 0,
      guide: s.guide !== false,
      sound: s.sound !== false
    };
  }
  function playerId() {
    var id = null;
    try { id = localStorage.getItem('velvetRoyal.playerId'); } catch (err) {}
    if (!id) {
      id = 'p-' + Array.from(crypto.getRandomValues(new Uint8Array(12)))
        .map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      try { localStorage.setItem('velvetRoyal.playerId', id); } catch (err) {}
    }
    return id;
  }

  var online = {
    active: false,          // in a room (lobby or game)
    inGame: false,          // table UI is showing
    serverUrl: 'https://velvet-royal.kirihara7564.workers.dev',
    dirWs: null, roomWs: null,
    dirConnected: false, roomConnected: false,
    friendCode: null, friends: [], requests: [], invites: [],
    code: null, yourSeat: -1, token: null, isHost: false,
    state: null, boardShown: 0, handShown: 0,
    intentionalClose: false, reconnectAttempts: 0, reconnectTimer: null,
    renderQueue: Promise.resolve(),
    raise: { min: 0, max: 0, value: 0, open: false },
    labelEls: {}, avatarBySlot: {}
  };

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg; el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.add('hidden'); }, 3200);
  }
  function banner(main, sub, ms) {
    var el = $('banner');
    $('banner-main').textContent = main;
    $('banner-sub').textContent = sub || '';
    el.classList.remove('hidden');
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(banner._t);
    banner._t = setTimeout(function () { el.classList.add('hidden'); }, ms || 2100);
  }
  function logLine(text) {
    var log = $('log');
    var div = document.createElement('div');
    div.textContent = text;
    log.appendChild(div);
    while (log.children.length > 9) log.removeChild(log.children[0]);
  }
  function beep(freq, dur) {
    if (!mySettings().sound) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      beep.ctx = beep.ctx || new AC();
      var osc = beep.ctx.createOscillator(), g = beep.ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      g.gain.setValueAtTime(0.08, beep.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, beep.ctx.currentTime + dur);
      osc.connect(g); g.connect(beep.ctx.destination);
      osc.start(); osc.stop(beep.ctx.currentTime + dur);
    } catch (err) {}
  }

  function setStatus(text, kind) {
    var el = $('online-status');
    el.textContent = text;
    el.className = 'online-status' + (kind ? ' ' + kind : '');
    var conn = $('online-conn');
    if (online.inGame) {
      conn.textContent = text;
      conn.classList.remove('hidden');
      // Normal status is a brief toast so it does not cover the table;
      // warnings/errors (disconnect, reconnecting) stay visible.
      clearTimeout(online.connTimer);
      if (!kind) {
        online.connTimer = setTimeout(function () {
          conn.classList.add('hidden');
        }, 2500);
      }
    }
  }

  function normalizeServerUrl(value) {
    var v = (value || '').trim().replace(/\/+$/, '');
    if (!v) return '';
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    try {
      var u = new URL(v);
      return u.origin;
    } catch (err) { return ''; }
  }
  function wsUrl(path) {
    return online.serverUrl.replace(/^http/i, 'ws') + path;
  }
  function storedServerUrl() {
    try { return localStorage.getItem('velvetRoyal.serverUrl') || ''; } catch (err) { return ''; }
  }
  function tokenKey(code) { return 'velvetRoyal.token.' + online.serverUrl + '.' + code; }
  function loadToken(code) {
    try { return localStorage.getItem(tokenKey(code)); } catch (err) { return null; }
  }
  function saveToken(code, token) {
    try { localStorage.setItem(tokenKey(code), token); } catch (err) {}
  }

  // ---------------- directory connection ----------------
  function connectDirectory() {
    if (!online.serverUrl) {
      setStatus('サーバーが未設定です。デプロイ後に表示されるURLを入力して「接続」を押してください。ソロプレイ等はそのまま遊べます。', 'warn');
      $('online-server-note').textContent =
        'オンライン対戦にはサーバー（Cloudflare）へのデプロイが必要です。まだの場合は、まずソロで遊んでください。';
      return;
    }
    if (online.dirWs && online.dirWs.readyState <= 1) return;
    setStatus('サーバーに接続中…');
    var ws;
    try { ws = new WebSocket(wsUrl('/ws/directory')); }
    catch (err) { setStatus('接続できませんでした。URLを確認してください。', 'error'); return; }
    online.dirWs = ws;
    ws.onopen = function () {
      online.dirConnected = true;
      var s = mySettings();
      ws.send(JSON.stringify({ type: 'hello', playerId: playerId(), name: s.name, avatar: s.avatar }));
      setStatus('サーバーに接続しました');
      $('online-server-note').textContent = '';
    };
    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (err) { return; }
      handleDirectoryMessage(msg);
    };
    ws.onclose = function () {
      online.dirConnected = false;
      if (online.dirWs === ws) online.dirWs = null;
      if (!$('online-screen').classList.contains('hidden') || online.active) {
        setStatus('サーバーとの接続が切れました。再接続を試みます…', 'warn');
        setTimeout(connectDirectory, 3000);
      }
    };
    ws.onerror = function () {
      setStatus('接続エラー。サーバーURLと通信環境を確認してください。', 'error');
    };
  }

  function handleDirectoryMessage(msg) {
    if (msg.type === 'welcome') {
      online.friendCode = msg.friendCode;
      online.friends = msg.friends || [];
      online.requests = msg.requests || [];
      online.invites = msg.invites || [];
      renderFriends();
    } else if (msg.type === 'friends') {
      online.friends = msg.friends || [];
      renderFriends();
    } else if (msg.type === 'friendRequestReceived') {
      online.requests = msg.requests || [];
      renderFriends();
      toast('フレンド申請が届きました');
      beep(1320, 0.15);
    } else if (msg.type === 'friendRequestSent') {
      toast((msg.name || '相手') + ' にフレンド申請を送りました');
    } else if (msg.type === 'inviteReceived') {
      online.invites = online.invites.filter(function (inv) {
        return !(inv.from === msg.invite.from && inv.roomCode === msg.invite.roomCode);
      });
      online.invites.push(msg.invite);
      renderFriends();
      toast(msg.invite.fromName + ' からルーム ' + msg.invite.roomCode + ' への招待が届きました');
      beep(1568, 0.2);
    } else if (msg.type === 'inviteSent') {
      toast('招待を送りました');
    } else if (msg.type === 'error') {
      toast(msg.message || 'エラーが発生しました');
    }
  }

  function dirSend(obj) {
    if (online.dirWs && online.dirWs.readyState === 1) {
      online.dirWs.send(JSON.stringify(obj));
      return true;
    }
    toast('サーバーに接続されていません');
    return false;
  }

  // ---------------- friends UI ----------------
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function renderFriends() {
    $('online-my-code').textContent = online.friendCode || '接続後に表示';
    // requests
    var reqBox = $('online-requests');
    reqBox.innerHTML = '';
    online.requests.forEach(function (req) {
      var item = el('div', 'online-item');
      item.appendChild(el('span', 'grow', req.name + ' からフレンド申請'));
      var accept = el('button', 'primary-btn', '承認');
      accept.addEventListener('click', function () {
        dirSend({ type: 'friendRespond', from: req.from, accept: true });
      });
      var decline = el('button', 'secondary-btn', '辞退');
      decline.addEventListener('click', function () {
        dirSend({ type: 'friendRespond', from: req.from, accept: false });
        online.requests = online.requests.filter(function (r) { return r.from !== req.from; });
        renderFriends();
      });
      item.appendChild(accept); item.appendChild(decline);
      reqBox.appendChild(item);
    });
    // invites
    var invBox = $('online-invites');
    invBox.innerHTML = '';
    if (!online.invites.length) invBox.appendChild(el('p', 'online-note', '招待はありません'));
    online.invites.forEach(function (inv) {
      var item = el('div', 'online-item');
      var label = el('span', 'grow');
      label.appendChild(el('div', null, inv.fromName + ' のルーム ' + inv.roomCode));
      item.appendChild(label);
      var join = el('button', 'primary-btn', '参加');
      join.addEventListener('click', function () { joinRoom(inv.roomCode); });
      var dismiss = el('button', 'secondary-btn', '消す');
      dismiss.addEventListener('click', function () {
        dirSend({ type: 'inviteDismiss', roomCode: inv.roomCode, from: inv.from });
        online.invites = online.invites.filter(function (i) { return i !== inv; });
        renderFriends();
      });
      item.appendChild(join); item.appendChild(dismiss);
      invBox.appendChild(item);
    });
    // friend list (home + room invite list)
    function friendItem(friend, withInvite) {
      var item = el('div', 'online-item');
      var dot = el('span', 'presence-dot' + (friend.online ? ' on' : ''));
      item.appendChild(dot);
      var label = el('span', 'grow');
      label.appendChild(el('div', null, friend.name));
      label.appendChild(el('div', 'sub', friend.online ? 'オンライン' : 'オフライン'));
      item.appendChild(label);
      if (withInvite) {
        var invite = el('button', 'secondary-btn', '招待');
        invite.disabled = !online.code;
        invite.addEventListener('click', function () {
          dirSend({ type: 'invite', to: friend.playerId, roomCode: online.code });
        });
        item.appendChild(invite);
      } else {
        var remove = el('button', 'secondary-btn', '削除');
        remove.addEventListener('click', function () {
          dirSend({ type: 'friendRemove', playerId: friend.playerId });
        });
        item.appendChild(remove);
      }
      return item;
    }
    var listBox = $('online-friends');
    listBox.innerHTML = '';
    if (!online.friends.length) {
      listBox.appendChild(el('p', 'online-note',
        online.dirConnected ? 'まだフレンドがいません。相手のコードを入力して申請してください。'
          : '接続するとフレンド一覧が表示されます'));
    }
    online.friends.forEach(function (f) { listBox.appendChild(friendItem(f, false)); });
    var roomBox = $('online-room-friends');
    roomBox.innerHTML = '';
    if (!online.friends.length) roomBox.appendChild(el('p', 'online-note', 'フレンドがいません'));
    online.friends.forEach(function (f) { roomBox.appendChild(friendItem(f, true)); });
  }

  // ---------------- room connection ----------------
  function roomSend(obj) {
    if (online.roomWs && online.roomWs.readyState === 1) {
      online.roomWs.send(JSON.stringify(obj));
      return true;
    }
    toast('ルームに接続されていません');
    return false;
  }

  function createRoom() {
    if (!online.serverUrl) { toast('先にサーバーURLを入力して接続してください'); return; }
    var blinds = $('online-create-blinds').value.split('/').map(Number);
    var settings = {
      mode: $('online-create-mode').value,
      smallBlind: blinds[0], bigBlind: blinds[1],
      buyin: Number($('online-create-buyin').value),
      maxPlayers: Number($('online-create-max').value)
    };
    setStatus('ルームを作成中…');
    fetch(online.serverUrl + '/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: settings })
    }).then(function (res) {
      if (!res.ok) throw new Error('create failed');
      return res.json();
    }).then(function (data) {
      joinRoom(data.code);
    }).catch(function () {
      setStatus('ルームを作成できませんでした。サーバーURLと通信環境を確認してください。', 'error');
    });
  }

  function joinRoom(code) {
    code = String(code || '').replace(/[^0-9]/g, '');
    if (!/^[0-9]{6}$/.test(code)) { toast('6桁のルーム番号を入力してください'); return; }
    if (!online.serverUrl) { toast('先にサーバーURLを入力して接続してください'); return; }
    online.code = code;
    online.intentionalClose = false;
    online.reconnectAttempts = 0;
    connectRoom();
  }

  function connectRoom() {
    if (online.roomWs) {
      try { online.roomWs.close(); } catch (err) {}
      online.roomWs = null;
    }
    setStatus('ルーム ' + online.code + ' に接続中…');
    var ws;
    try { ws = new WebSocket(wsUrl('/ws/room/' + online.code)); }
    catch (err) { setStatus('接続できませんでした。', 'error'); return; }
    online.roomWs = ws;
    ws.onopen = function () {
      online.roomConnected = true;
      online.reconnectAttempts = 0;
      var s = mySettings();
      ws.send(JSON.stringify({
        type: 'join', playerId: playerId(), name: s.name, avatar: s.avatar,
        reconnectToken: loadToken(online.code) || undefined
      }));
    };
    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (err) { return; }
      handleRoomMessage(msg);
    };
    ws.onclose = function () {
      online.roomConnected = false;
      if (online.roomWs === ws) online.roomWs = null;
      if (online.intentionalClose || !online.active) return;
      // automatic reconnect with the stored token
      online.reconnectAttempts++;
      var delay = Math.min(10000, 1000 * Math.pow(2, online.reconnectAttempts - 1));
      setStatus('接続が切れました。' + Math.round(delay / 1000) + '秒後に再接続します…', 'warn');
      clearTimeout(online.reconnectTimer);
      online.reconnectTimer = setTimeout(function () {
        if (online.active && !online.intentionalClose) connectRoom();
      }, delay);
    };
    ws.onerror = function () { /* onclose follows */ };
  }

  function handleRoomMessage(msg) {
    if (msg.type === 'joined') {
      online.active = true;
      online.yourSeat = msg.yourSeat;
      online.isHost = !!msg.isHost;
      online.token = msg.reconnectToken;
      if (msg.reconnectToken) saveToken(online.code, msg.reconnectToken);
      setStatus(msg.reconnected ? '再接続しました' : 'ルーム ' + online.code + ' に参加しました');
      showRoomLobby();
      renderFriends();
    } else if (msg.type === 'state') {
      online.state = msg;
      online.yourSeat = msg.yourSeat;
      online.isHost = msg.hostId === playerId();
      queueRender(msg);
    } else if (msg.type === 'chat') {
      appendChat(msg.message);
    } else if (msg.type === 'left') {
      // server acknowledged our leave
    } else if (msg.type === 'error') {
      toast(msg.message || 'エラーが発生しました');
      if (!online.active &&
          (msg.code === 'no_room' || msg.code === 'room_full' || msg.code === 'seat_taken')) {
        online.active = false;
        online.intentionalClose = true;
        setStatus(msg.message, 'error');
        showHome();
      }
    }
  }

  function appendChat(message) {
    if (!message) return;
    var box = $('chat-messages');
    var div = document.createElement('div');
    div.className = 'chat-msg' + (message.system ? ' system' : '');
    if (message.name) {
      var who = document.createElement('span');
      who.className = 'who';
      who.textContent = message.name;
      div.appendChild(who);
    }
    div.appendChild(document.createTextNode(message.text));
    box.appendChild(div);
    while (box.children.length > 60) box.removeChild(box.children[0]);
    box.scrollTop = box.scrollHeight;
    if (message.system) logLine(message.text);
  }

  // ---------------- lobby rendering ----------------
  function showHome() {
    $('online-home').classList.remove('hidden');
    $('online-room').classList.add('hidden');
  }
  function showRoomLobby() {
    $('online-screen').classList.remove('hidden');
    $('online-home').classList.add('hidden');
    $('online-room').classList.remove('hidden');
    $('online-room-code').textContent = online.code;
    drawQr();
    if (online.state) renderLobby(online.state);
  }
  function drawQr() {
    var canvas = $('online-qr');
    var url = online.serverUrl + '/?room=' + online.code;
    try {
      var qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      var count = qr.getModuleCount();
      var size = canvas.width;
      var cell = size / (count + 2);
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#1a0f1e';
      for (var r = 0; r < count; r++) {
        for (var c = 0; c < count; c++) {
          if (qr.isDark(r, c)) ctx.fillRect((c + 1) * cell, (r + 1) * cell, cell + 0.5, cell + 0.5);
        }
      }
    } catch (err) {
      // QR is a convenience; the 6-digit code always works
    }
  }

  function renderLobby(state) {
    var s = state.settings;
    $('online-room-settings').textContent =
      (s.mode === 'tournament' ? 'トーナメント' : 'キャッシュゲーム') +
      ' ・ ブラインド ' + fmt(s.smallBlind) + ' / ' + fmt(s.bigBlind) +
      ' ・ 初期チップ ' + fmt(s.buyin) + ' ・ 最大' + s.maxPlayers + '人';
    var seatsBox = $('online-seats');
    seatsBox.innerHTML = '';
    var occupied = 0;
    state.seats.forEach(function (seat) {
      if (!seat) return;
      occupied++;
      var item = el('div', 'online-item');
      if (!seat.isCPU) item.appendChild(el('span', 'presence-dot' + (seat.connected ? ' on' : '')));
      var label = el('span', 'grow');
      label.appendChild(el('div', null,
        seat.name + (seat.seat === state.yourSeat ? '（あなた）' : '') +
        (seat.isHost ? ' 👑ホスト' : '') + (seat.isCPU ? ' 🤖CPU' : '')));
      label.appendChild(el('div', 'sub',
        fmt(seat.stack) + ' チップ' +
        (seat.isCPU && seat.personality ? ' ・ ' + CPU.PERSONALITIES[seat.personality].label : '') +
        (!seat.isCPU && !seat.connected ? ' ・ 切断中（再接続待ち）' : '')));
      item.appendChild(label);
      if (online.isHost && seat.isCPU && state.phase !== 'playing') {
        var remove = el('button', 'secondary-btn', '削除');
        remove.addEventListener('click', function () {
          roomSend({ type: 'removeCpu', seat: seat.seat });
        });
        item.appendChild(remove);
      }
      seatsBox.appendChild(item);
    });
    for (var i = occupied; i < s.maxPlayers; i++) {
      seatsBox.appendChild(el('div', 'online-item', '空席'));
    }
    var hostSettings = $('online-host-settings');
    hostSettings.classList.toggle('hidden', !online.isHost || state.phase === 'playing');
    if (online.isHost) {
      $('online-set-mode').value = s.mode;
      $('online-set-blinds').value = s.smallBlind + '/' + s.bigBlind;
      $('online-set-buyin').value = String(s.buyin);
      $('online-set-max').value = String(s.maxPlayers);
    }
    var addCpuBtn = $('online-add-cpu');
    addCpuBtn.disabled = !online.isHost || state.phase === 'playing' || occupied >= s.maxPlayers;
    addCpuBtn.textContent = occupied >= s.maxPlayers ? 'CPUを追加（満席）' : 'CPUを追加';
    var startBtn = $('online-start');
    var note = $('online-start-note');
    if (state.phase === 'finished') {
      startBtn.textContent = 'もう一度プレイ（ホスト）';
      startBtn.disabled = !online.isHost;
      note.textContent = 'トーナメント終了。ホストが開始すると全員同額で再開します。';
    } else if (online.isHost) {
      startBtn.textContent = 'ゲーム開始';
      startBtn.disabled = occupied < 2;
      note.textContent = occupied < 2
        ? '2人以上で開始できます。CPUを追加するか、友人を招待してください。'
        : '準備ができたら開始してください。途中参加も可能です。';
    } else {
      startBtn.textContent = 'ホストの開始を待っています…';
      startBtn.disabled = true;
      note.textContent = 'ホストがゲームを開始すると自動で卓に移ります。';
    }
  }

  // ---------------- table rendering ----------------
  function slotOf(seatIdx) {
    return ((seatIdx - online.yourSeat) % 6 + 6) % 6;
  }
  function seatAtSlot(state, slot) {
    var found = null;
    state.seats.forEach(function (seat) {
      if (seat && slotOf(seat.seat) === slot) found = seat;
    });
    return found;
  }

  function enterTable() {
    if (online.inGame) return;
    online.inGame = true;
    $('online-screen').classList.add('hidden');
    $('title-screen').classList.add('hidden');
    $('topbar').classList.remove('hidden');
    $('hero-panel').classList.remove('hidden');
    $('log').classList.remove('hidden');
    $('chat-title').textContent = 'オンライン チャット';
    $('mode-label').textContent = 'オンライン対戦 ・ ルーム ' + online.code;
    online.boardShown = 0;
    online.handShown = 0;
    online.avatarBySlot = {};
    for (var slot = 0; slot < 6; slot++) Scene.setSeatAvatar(slot, null);
    Scene.clearCards();
    Scene.setPotChips(0);
    Scene.moveButton(null);
    buildLabels();
    setStatus('ルーム ' + online.code + ' ・ 接続中');
  }

  function buildLabels() {
    var container = $('seat-labels');
    container.innerHTML = '';
    online.labelEls = {};
    for (var slot = 1; slot < 6; slot++) {
      var label = document.createElement('div');
      label.className = 'seat-label hidden';
      label.innerHTML = '<div><span class="sname"></span><span class="spersonality"></span></div>' +
        '<div class="sstack"></div><div class="sbet"></div><div class="saction-wrap"></div>';
      container.appendChild(label);
      online.labelEls[slot] = label;
    }
  }

  function updateLabels(state) {
    for (var slot = 1; slot < 6; slot++) {
      var label = online.labelEls[slot];
      if (!label) continue;
      var seat = seatAtSlot(state, slot);
      if (!seat) { label.classList.add('hidden'); continue; }
      label.classList.remove('hidden');
      label.querySelector('.sname').textContent = seat.name + (seat.isHost ? ' 👑' : '');
      label.querySelector('.spersonality').textContent = seat.isCPU && seat.personality
        ? CPU.PERSONALITIES[seat.personality].label : (!seat.connected ? '切断中' : '');
      label.querySelector('.sstack').textContent = seat.sittingOut && state.settings.mode === 'tournament'
        ? '脱落' : fmt(seat.stack);
      label.querySelector('.sbet').textContent = seat.bet > 0 ? 'ベット ' + fmt(seat.bet) : '';
      var wrap = label.querySelector('.saction-wrap');
      if (seat.lastAction && seat.inHand) {
        var cls = seat.lastAction === 'チェック' ? 'check' :
          seat.lastAction === 'コール' ? 'call' :
          seat.lastAction === 'フォールド' ? 'fold' : '';
        var span = document.createElement('span');
        span.className = 'saction ' + cls;
        span.textContent = seat.lastAction;
        wrap.innerHTML = '';
        wrap.appendChild(span);
      } else wrap.innerHTML = '';
      label.classList.toggle('folded', seat.folded || seat.sittingOut || !seat.connected);
      label.classList.toggle('active', state.actionOnSeat === seat.seat);
    }
    // keep labels glued to their 3D seats
    if (!updateLabels._raf) {
      var step = function () {
        if (!online.inGame) { updateLabels._raf = false; return; }
        for (var s2 = 1; s2 < 6; s2++) {
          var l2 = online.labelEls[s2];
          if (!l2 || l2.classList.contains('hidden')) continue;
          var pos = Scene.seatScreenPos(s2);
          var lx2 = Math.max(72, Math.min(window.innerWidth - 72, pos.x));
          var minY2 = lx2 > window.innerWidth - 460 ? 124 : 112;
          l2.style.left = lx2 + 'px';
          l2.style.top = Math.max(pos.y, minY2) + 'px';
          l2.style.display = pos.behind ? 'none' : '';
        }
        requestAnimationFrame(step);
      };
      updateLabels._raf = true;
      requestAnimationFrame(step);
    }
  }

  function syncAvatarsAndChips(state) {
    for (var slot = 0; slot < 6; slot++) {
      var seat = seatAtSlot(state, slot);
      var avatarKey = seat ? seat.avatar + ':' + seat.name : null;
      if (online.avatarBySlot[slot] !== avatarKey) {
        online.avatarBySlot[slot] = avatarKey;
        Scene.setSeatAvatar(slot, seat ? seat.avatar : null);
      }
      Scene.setStackChips(slot, seat ? seat.stack : 0);
      if (seat) Scene.setBetChips(slot, seat.bet, false);
    }
  }

  function updateTopAndHero(state) {
    // room code lives in the connection pill; keep the top bar short
    $('blinds-label').textContent = 'ブラインド ' + fmt(state.blinds.sb) + ' / ' + fmt(state.blinds.bb) +
      (state.tournament ? ' ・ レベル' + state.tournament.level : '');
    $('hand-label').textContent = 'ハンド #' + Math.max(1, state.handNumber);
    $('pot-amount').textContent = fmt(state.pot);
    var hero = state.seats[state.yourSeat];
    if (hero) {
      $('hero-name').textContent = hero.name;
      $('hero-stack').textContent = fmt(hero.stack);
      var handEl = $('hero-hand');
      if (mySettings().guide && hero.hole && hero.hole.length && !hero.folded) {
        var ev = E.evaluate(hero.hole.concat(state.board));
        handEl.textContent = '現在の役: ' + ev.name;
        handEl.classList.remove('hidden');
        var guideCurrent = $('guide-current');
        if (guideCurrent) {
          guideCurrent.innerHTML = 'あなたの手札: <strong>' +
            hero.hole.map(E.cardLabel).join(' ') + '</strong><br>現在の役: <strong>' + ev.name + '</strong>';
        }
      } else handEl.classList.add('hidden');
    }
  }

  function queueRender(state) {
    online.renderQueue = online.renderQueue.then(function () {
      return renderState(state);
    }).catch(function () { /* keep the queue alive */ });
  }

  async function renderState(state) {
    if (!online.active) return;
    if (state.phase === 'lobby') {
      if (online.inGame) exitTableToLobby();
      showRoomLobby();
      renderLobby(state);
      return;
    }
    if (state.phase === 'finished') {
      // show the table result briefly, then the lobby for a rematch
      if (online.inGame) await renderTable(state);
      showRoomLobby();
      renderLobby(state);
      return;
    }
    enterTable();
    await renderTable(state);
  }

  function exitTableToLobby() {
    online.inGame = false;
    $('topbar').classList.add('hidden');
    $('hero-panel').classList.add('hidden');
    $('action-bar').classList.add('hidden');
    $('next-bar').classList.add('hidden');
    $('log').classList.add('hidden');
    $('online-conn').classList.add('hidden');
    $('guide-panel').classList.add('hidden');
    $('seat-labels').innerHTML = '';
  }

  async function renderTable(state) {
    var events = state.events || [];
    var hero = state.seats[state.yourSeat];
    syncAvatarsAndChips(state);
    updateTopAndHero(state);
    updateLabels(state);
    Scene.setActiveSlot(state.actionOnSeat >= 0 ? slotOf(state.actionOnSeat) : null);
    if (state.buttonSeat >= 0) Scene.moveButton(slotOf(state.buttonSeat));

    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev.type === 'handStart') {
        online.boardShown = 0;
        online.handShown = state.handNumber;
        $('next-bar').classList.add('hidden');
        var slotCards = {};
        state.seats.forEach(function (seat) {
          if (seat && seat.inHand && seat.seat !== state.yourSeat) slotCards[slotOf(seat.seat)] = [null, null];
        });
        banner('ハンド #' + state.handNumber, '', 1100);
        await Scene.dealHoleCards(slotCards, hero && hero.hole ? hero.hole : []);
        syncAvatarsAndChips(state);
      } else if (ev.type === 'street') {
        await Scene.collectBetsToPot();
        Scene.setPotChips(state.pot);
        banner(STREET_NAMES[ev.street] || ev.street, 'ポット ' + fmt(state.pot), 1200);
        beep(880, 0.08);
        await Scene.showBoard(state.board, online.boardShown);
        online.boardShown = state.board.length;
        syncAvatarsAndChips(state);
      } else if (ev.type === 'fold' && ev.seat != null && ev.seat !== state.yourSeat) {
        Scene.muckSeatCards(slotOf(ev.seat));
        Scene.reaction(slotOf(ev.seat), 'lose');
      } else if (ev.type === 'allin' && ev.seat != null) {
        var allinSeat = state.seats[ev.seat];
        if (allinSeat) banner(allinSeat.name + ' オールイン！', fmt(allinSeat.bet), 1300);
        beep(520, 0.25);
      }
    }
    // board catch-up (reconnect mid-hand)
    if (state.board.length > online.boardShown && !events.some(function (e) { return e.type === 'street'; })) {
      if (online.handShown !== state.handNumber) {
        // reconnected into a running hand: rebuild cards from snapshot
        online.handShown = state.handNumber;
        var slotCards2 = {};
        state.seats.forEach(function (seat) {
          if (seat && seat.inHand && !seat.folded && seat.seat !== state.yourSeat) {
            slotCards2[slotOf(seat.seat)] = [null, null];
          }
        });
        await Scene.dealHoleCards(slotCards2, hero && hero.hole ? hero.hole : []);
      }
      await Scene.showBoard(state.board, online.boardShown);
      online.boardShown = state.board.length;
    }
    if (state.phase === 'playing') {
      Scene.setPotChips(Math.max(0, state.pot -
        state.seats.reduce(function (sum, s) { return sum + (s ? s.bet : 0); }, 0)));
      $('next-bar').classList.add('hidden');
    }
    if (state.phase === 'handEnd' && state.result) {
      await renderHandEnd(state);
    }
    updateActionBar(state);
    updateLabels(state);
    updateTopAndHero(state);
  }

  async function renderHandEnd(state) {
    var result = state.result;
    if (online._handEndShown === state.handNumber) return;
    online._handEndShown = state.handNumber;
    await Scene.collectBetsToPot();
    if (result.showdown && result.hands) {
      var reveals = [];
      Object.keys(result.hands).forEach(function (seatIdx) {
        var seat = state.seats[Number(seatIdx)];
        if (seat && Number(seatIdx) !== state.yourSeat) {
          reveals.push(Scene.revealSeatCards(slotOf(Number(seatIdx)), result.hands[seatIdx].hole));
        }
      });
      await Promise.all(reveals);
    }
    var summary = [];
    for (var i = 0; i < result.pots.length; i++) {
      var pot = result.pots[i];
      var names = pot.winners.map(function (seatIdx) {
        return state.seats[seatIdx] ? state.seats[seatIdx].name : '?';
      }).join('、');
      summary.push(fmt(pot.amount) + ' → ' + names + (pot.handName ? '（' + pot.handName + '）' : ''));
      for (var w = 0; w < pot.winners.length; w++) {
        Scene.reaction(slotOf(pot.winners[w]), 'win');
        await Scene.awardPotTo(slotOf(pot.winners[w]), Math.floor(pot.amount / pot.winners.length));
      }
    }
    syncAvatarsAndChips(state);
    var heroWon = (result.payouts[state.yourSeat] || 0) > 0;
    Scene.highlightHeroCards(heroWon);
    if (heroWon) {
      beep(1046, 0.3);
      Scene.burstConfetti(Scene.tableCenter());
      banner('勝利！', '+' + fmt(result.payouts[state.yourSeat]), 2400);
    } else {
      var winnerSeat = result.pots[0] && state.seats[result.pots[0].winners[0]];
      if (winnerSeat) banner(winnerSeat.name + ' の勝利', result.pots[0].handName || '', 2000);
    }
    $('next-summary').innerHTML = summary.join('<br>') +
      '<br><span style="color:#b7a888">次のハンドは自動で始まります</span>';
    var hero = state.seats[state.yourSeat];
    var broke = hero && hero.stack === 0;
    $('btn-next-hand').classList.add('hidden');
    $('btn-rebuy').classList.toggle('hidden', !(broke && state.settings.mode === 'cash'));
    $('btn-rebuy').textContent = 'リバイ（' + fmt(state.settings.buyin) + '）';
    $('btn-leave').textContent = '離席する';
    $('next-bar').classList.remove('hidden');
  }

  // ---------------- action bar ----------------
  function updateActionBar(state) {
    var bar = $('action-bar');
    var myTurn = state.phase === 'playing' && state.actionOnSeat === state.yourSeat && state.legal;
    if (!myTurn) {
      bar.classList.add('hidden');
      online.raise.open = false;
      $('raise-panel').classList.add('hidden');
      return;
    }
    var legal = state.legal;
    var wasHidden = bar.classList.contains('hidden');
    bar.classList.remove('hidden');
    if (wasHidden) beep(1174, 0.12);
    $('btn-fold').disabled = false;
    var callBtn = $('btn-check-call');
    callBtn.disabled = !(legal.check || legal.call > 0);
    callBtn.textContent = legal.check ? 'チェック' : 'コール ' + fmt(legal.call);
    var raiseBtn = $('btn-raise');
    raiseBtn.disabled = !legal.canRaise;
    if (!online.raise.open) {
      raiseBtn.textContent = state.currentBet === 0 ? 'ベット' : 'レイズ';
      raiseBtn.classList.remove('confirm');
      online.raise.min = legal.minRaiseTo;
      online.raise.max = legal.maxRaiseTo;
      online.raise.value = Math.min(legal.maxRaiseTo,
        Math.max(legal.minRaiseTo, state.currentBet === 0 ? state.blinds.bb * 3 : state.currentBet * 2.5));
      online.raise.value = Math.round(online.raise.value / 10) * 10;
    }
    $('btn-allin').disabled = legal.allInTo <= 0;
    $('btn-allin').textContent = 'オールイン ' + fmt(legal.allInTo);
    var hint = '';
    var hero = state.seats[state.yourSeat];
    if (mySettings().guide && hero && hero.hole) {
      hint = '現在の役: ' + E.evaluate(hero.hole.concat(state.board)).name;
      if (legal.toCall > 0) {
        hint += ' ・ コール額 ' + fmt(legal.toCall) +
          '（ポットオッズ約' + Math.round(legal.toCall / (state.pot + legal.toCall) * 100) + '%）';
      }
    }
    if (state.turnDeadline) {
      var remain = Math.max(0, Math.round((state.turnDeadline - Date.now()) / 1000));
      hint += (hint ? ' ・ ' : '') + '残り約' + remain + '秒';
    }
    $('action-hint').textContent = hint;
    syncRaiseUI(state);
  }
  function syncRaiseUI(state) {
    state = state || online.state;
    if (!state) return;
    var slider = $('raise-slider');
    var range = online.raise.max - online.raise.min;
    slider.max = 1000;
    slider.value = range > 0 ? Math.round((online.raise.value - online.raise.min) / range * 1000) : 1000;
    $('raise-amount').textContent = fmt(online.raise.value);
    if (online.raise.open) {
      $('btn-raise').textContent =
        (state.currentBet === 0 ? 'ベット ' : 'レイズ ') + fmt(online.raise.value) + ' 確定';
    }
  }
  function submitAction(action) {
    Scene.shiftHeroCards(0);
    online.raise.open = false;
    $('raise-panel').classList.add('hidden');
    $('action-bar').classList.add('hidden');
    roomSend({ type: 'action', action: action });
  }

  // ---------------- leave / open / bindings ----------------
  function leaveRoom(toTitle) {
    online.intentionalClose = true;
    clearTimeout(online.reconnectTimer);
    if (online.roomWs && online.roomWs.readyState === 1) {
      try { online.roomWs.send(JSON.stringify({ type: 'leave' })); } catch (err) {}
    }
    if (online.roomWs) { try { online.roomWs.close(); } catch (err) {} }
    online.roomWs = null;
    online.active = false;
    online.code = null;
    online.state = null;
    online.yourSeat = -1;
    exitTableToLobby();
    $('guide-panel').classList.add('hidden');
    $('chat-title').textContent = 'CPUチャット';
    if (toTitle) {
      $('online-screen').classList.add('hidden');
      $('title-screen').classList.remove('hidden');
      restoreBackdrop();
    } else {
      showHome();
      setStatus(online.dirConnected ? 'サーバーに接続しました' : 'サーバー未接続', online.dirConnected ? '' : 'warn');
    }
  }
  function restoreBackdrop() {
    var slots = [1, 2, 3, 4, 5];
    slots.forEach(function (slot, i) {
      Scene.setSeatAvatar(slot, CPU.ROSTER[i].avatar);
      Scene.setStackChips(slot, 10000);
      Scene.setBetChips(slot, 0, false);
    });
    Scene.setSeatAvatar(0, mySettings().avatar);
    Scene.setStackChips(0, 10000);
    Scene.setPotChips(2400);
    Scene.clearCards();
    Scene.moveButton(3);
    online.avatarBySlot = {};
  }

  function open() {
    $('online-screen').classList.remove('hidden');
    var input = $('online-server-url');
    if (!input.value) {
      input.value = storedServerUrl() || online.serverUrl ||
        (location.protocol === 'http:' || location.protocol === 'https:' ? location.origin : '');
    }
    online.serverUrl = normalizeServerUrl(input.value);
    if (online.active && online.code) showRoomLobby();
    else showHome();
    connectDirectory();
    renderFriends();
  }
  function close() {
    $('online-screen').classList.add('hidden');
    if (!online.active) $('title-screen').classList.remove('hidden');
  }

  function bind() {
    $('online-close').addEventListener('click', close);
    $('online-connect').addEventListener('click', function () {
      online.serverUrl = normalizeServerUrl($('online-server-url').value);
      if (!online.serverUrl) { toast('サーバーURLを入力してください'); return; }
      try { localStorage.setItem('velvetRoyal.serverUrl', online.serverUrl); } catch (err) {}
      if (online.dirWs) { try { online.dirWs.close(); } catch (err) {} online.dirWs = null; }
      connectDirectory();
    });
    $('online-create').addEventListener('click', function () {
      online.serverUrl = normalizeServerUrl($('online-server-url').value) || online.serverUrl;
      createRoom();
    });
    $('online-join').addEventListener('click', function () {
      online.serverUrl = normalizeServerUrl($('online-server-url').value) || online.serverUrl;
      joinRoom($('online-join-code').value);
    });
    $('online-join-code').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') $('online-join').click();
    });
    $('online-copy-code').addEventListener('click', function () {
      if (!online.friendCode) { toast('接続後に表示されます'); return; }
      copyText(online.friendCode, 'フレンドコードをコピーしました');
    });
    $('online-friend-add').addEventListener('click', function () {
      var code = $('online-friend-code').value.trim().toUpperCase();
      if (!code) { toast('相手のフレンドコードを入力してください'); return; }
      if (dirSend({ type: 'friendRequest', code: code })) $('online-friend-code').value = '';
    });
    $('online-copy-invite').addEventListener('click', function () {
      var text = 'VELVET ROYALで対戦しよう！ルーム番号 ' + online.code +
        '\n' + online.serverUrl + '/?room=' + online.code;
      copyText(text, '招待文をコピーしました');
    });
    $('online-add-cpu').addEventListener('click', function () { roomSend({ type: 'addCpu' }); });
    $('online-leave-room').addEventListener('click', function () { leaveRoom(false); });
    $('online-start').addEventListener('click', function () { roomSend({ type: 'start' }); });
    ['online-set-mode', 'online-set-blinds', 'online-set-buyin', 'online-set-max'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        var blinds = $('online-set-blinds').value.split('/').map(Number);
        roomSend({
          type: 'settings',
          settings: {
            mode: $('online-set-mode').value,
            smallBlind: blinds[0], bigBlind: blinds[1],
            buyin: Number($('online-set-buyin').value),
            maxPlayers: Number($('online-set-max').value)
          }
        });
      });
    });

    // action bar (app.js guards its own handlers while online is active)
    $('btn-fold').addEventListener('click', function () {
      if (online.active) submitAction({ type: 'fold' });
    });
    $('btn-check-call').addEventListener('click', function () {
      if (!online.active || !online.state || !online.state.legal) return;
      submitAction(online.state.legal.check ? { type: 'check' } : { type: 'call' });
    });
    $('btn-allin').addEventListener('click', function () {
      if (online.active) submitAction({ type: 'allin' });
    });
    $('btn-raise').addEventListener('click', function () {
      if (!online.active || !online.state) return;
      if (!online.raise.open) {
        online.raise.open = true;
        $('raise-panel').classList.remove('hidden');
        Scene.shiftHeroCards(-0.8);
        $('btn-raise').classList.add('confirm');
        syncRaiseUI();
        return;
      }
      submitAction(online.raise.value >= online.raise.max
        ? { type: 'allin' } : { type: 'raise', raiseTo: online.raise.value });
    });
    $('raise-slider').addEventListener('input', function (ev) {
      if (!online.active) return;
      var k = Number(ev.target.value) / 1000;
      var step = online.state ? Math.max(10, online.state.blinds.sb) : 10;
      online.raise.value = Math.round(
        (online.raise.min + (online.raise.max - online.raise.min) * k) / step) * step;
      online.raise.value = Math.max(online.raise.min, Math.min(online.raise.max, online.raise.value));
      syncRaiseUI();
    });
    function stepRaise(dir) {
      if (!online.active) return;
      var step = online.state ? Math.max(10, online.state.blinds.bb) : 100;
      online.raise.value = Math.max(online.raise.min,
        Math.min(online.raise.max, online.raise.value + dir * step));
      syncRaiseUI();
    }
    $('raise-minus').addEventListener('click', function () { stepRaise(-1); });
    $('raise-plus').addEventListener('click', function () { stepRaise(1); });
    document.querySelectorAll('.quick-bet').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!online.active || !online.state || !online.state.legal) return;
        var state = online.state;
        var target = state.currentBet + (state.pot + state.legal.toCall) * Number(btn.dataset.frac);
        online.raise.value = Math.max(online.raise.min,
          Math.min(online.raise.max, Math.round(target / 10) * 10));
        syncRaiseUI();
      });
    });
    $('btn-rebuy').addEventListener('click', function () {
      if (online.active) roomSend({ type: 'rebuy' });
    });
    $('btn-leave').addEventListener('click', function () {
      if (online.active) leaveRoom(true);
    });
  }

  function copyText(text, doneMessage) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast(doneMessage); }
      catch (err) { toast(text); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(doneMessage); }, fallback);
    } else fallback();
  }

  bind();

  // invite link / deep link parameters (?room=123456&server=https://...)
  (function fromUrl() {
    var params = new URLSearchParams(location.search);
    var room = params.get('room');
    var server = params.get('server');
    if (server) {
      online.serverUrl = normalizeServerUrl(server);
      try { localStorage.setItem('velvetRoyal.serverUrl', online.serverUrl); } catch (err) {}
    }
    if (room) {
      $('online-join-code').value = room.replace(/[^0-9]/g, '').slice(0, 6);
      open();
      toast('ルーム ' + room + ' への招待です。「参加する」を押してください。');
    }
  })();

  window.VelvetOnline = {
    open: open,
    isActive: function () { return online.active; },
    sendChat: function (text) {
      if (!online.active) return false;
      roomSend({ type: 'chat', text: text });
      return true;
    },
    leave: function () { if (online.active) leaveRoom(true); }
  };
})();
