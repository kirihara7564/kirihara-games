/*
 * VELVET ROYAL - client application.
 * Modes: solo (CPU), cash (persistent bankroll), tournament, and
 * online (Phase 2, server-authoritative; see js/online.js).
 */
(function () {
  'use strict';
  var E = window.VelvetEngine, CPU = window.VelvetCPU, Scene = window.VelvetScene;
  var $ = function (id) { return document.getElementById(id); };
  var fmt = function (n) { return Math.round(n).toLocaleString('ja-JP'); };

  // ---------------- persistent state ----------------
  var SAVE_KEY = 'velvetRoyal.v1';
  var save = {
    settings: {
      name: 'あなた', avatar: 0, cpuCount: 5, buyin: 10000,
      blinds: '50/100', venue: 'hotel', guide: true, sound: true, animSpeed: 1, quality: 'balanced'
    },
    bankroll: 100000,
    stats: { hands: 0, wins: 0, showdowns: 0, biggestPot: 0, tournaments: 0, tournamentWins: 0 }
  };
  try {
    var raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed.settings) Object.assign(save.settings, parsed.settings);
      if (typeof parsed.bankroll === 'number') save.bankroll = parsed.bankroll;
      if (parsed.stats) Object.assign(save.stats, parsed.stats);
    }
  } catch (err) { /* first run or storage unavailable: defaults stand */ }
  function persist() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (err) {}
  }

  // ---------------- sound (Web Audio synth) ----------------
  var audio = { ctx: null, master: null, ambientTimer: null, ambientNodes: [] };
  function ensureAudio() {
    if (!save.settings.sound) return null;
    if (!audio.ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audio.ctx = new AC();
      audio.master = audio.ctx.createGain();
      audio.master.gain.value = 0.5;
      audio.master.connect(audio.ctx.destination);
    }
    if (audio.ctx.state === 'suspended') audio.ctx.resume();
    return audio.ctx;
  }
  function tone(freq, dur, type, gain, delaySec, slideTo) {
    var ctx = ensureAudio(); if (!ctx) return;
    var t = ctx.currentTime + (delaySec || 0);
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type || 'sine'; osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain || 0.12, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(audio.master);
    osc.start(t); osc.stop(t + dur + 0.05);
  }
  function noiseBurst(dur, filterFreq, gain, delaySec) {
    var ctx = ensureAudio(); if (!ctx) return;
    var t = ctx.currentTime + (delaySec || 0);
    var len = Math.floor(ctx.sampleRate * dur);
    var buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource(); src.buffer = buffer;
    var filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = filterFreq;
    var g = ctx.createGain(); g.gain.value = gain;
    src.connect(filter); filter.connect(g); g.connect(audio.master);
    src.start(t);
  }
  var sfx = {
    click: function () { tone(880, 0.07, 'triangle', 0.06); },
    card: function () { noiseBurst(0.16, 2600, 0.14); },
    flip: function () { noiseBurst(0.12, 3400, 0.12); tone(1320, 0.08, 'triangle', 0.04, 0.05); },
    chips: function () { [0, 0.05, 0.11].forEach(function (d) { tone(3400 + Math.random() * 900, 0.09, 'square', 0.028, d); noiseBurst(0.05, 5200, 0.06, d); }); },
    check: function () { tone(190, 0.1, 'sine', 0.16); tone(150, 0.12, 'sine', 0.14, 0.13); },
    fold: function () { noiseBurst(0.2, 1200, 0.1); },
    turn: function () { tone(1046, 0.14, 'sine', 0.09); tone(1568, 0.18, 'sine', 0.07, 0.1); },
    win: function () { [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.34, 'triangle', 0.13, i * 0.11); }); sfx.chips(); },
    lose: function () { [392, 330, 262].forEach(function (f, i) { tone(f, 0.3, 'triangle', 0.09, i * 0.14); }); },
    allin: function () { tone(220, 0.5, 'sawtooth', 0.05, 0, 660); sfx.chips(); }
  };
  function startAmbient() {
    stopAmbient();
    if (!save.settings.sound) return;
    var chords = [[220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7], [164.8, 207.7, 261.6]];
    var idx = 0;
    function playChord() {
      var ctx = ensureAudio(); if (!ctx) return;
      chords[idx % chords.length].forEach(function (f) {
        var osc = ctx.createOscillator(), g = ctx.createGain();
        osc.type = 'sine'; osc.frequency.value = f;
        g.gain.setValueAtTime(0, ctx.currentTime);
        g.gain.linearRampToValueAtTime(0.016, ctx.currentTime + 1.6);
        g.gain.linearRampToValueAtTime(0, ctx.currentTime + 4.4);
        osc.connect(g); g.connect(audio.master);
        osc.start(); osc.stop(ctx.currentTime + 4.5);
      });
      idx++;
    }
    playChord();
    audio.ambientTimer = setInterval(playChord, 4400);
  }
  function stopAmbient() {
    if (audio.ambientTimer) { clearInterval(audio.ambientTimer); audio.ambientTimer = null; }
  }

  // ---------------- UI helpers ----------------
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg; el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 2600);
  }
  var bannerTimer = null;
  function banner(main, sub, ms) {
    var el = $('banner');
    $('banner-main').textContent = main;
    $('banner-sub').textContent = sub || '';
    el.classList.remove('hidden');
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { el.classList.add('hidden'); }, ms || 2100);
  }
  function logLine(text) {
    var log = $('log');
    var div = document.createElement('div');
    div.textContent = text;
    log.appendChild(div);
    while (log.children.length > 9) log.removeChild(log.children[0]);
  }
  function openModal(title, bodyHtml) {
    $('modal-title').textContent = title;
    $('modal-body').innerHTML = bodyHtml;
    $('modal').classList.remove('hidden');
  }
  function closeModal() { $('modal').classList.add('hidden'); }
  $('modal-close').addEventListener('click', function () { sfx.click(); closeModal(); });
  $('modal').addEventListener('click', function (ev) { if (ev.target === $('modal')) closeModal(); });
  document.querySelectorAll('.panel-close[data-close]').forEach(function (btn) {
    btn.addEventListener('click', function () { $(btn.dataset.close).classList.add('hidden'); });
  });

  // ---------------- game session state ----------------
  var session = null;   // { mode, game, players:[{...slot,isHero}], sessionId, ... }
  var sessionSeq = 0;
  var heroActionResolve = null;
  var autoNextTimer = null;

  var SLOT_SETS = { 1: [3], 2: [2, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5] };
  var MODE_NAMES = { solo: 'ソロプレイ', cash: 'キャッシュゲーム', tournament: 'トーナメント' };
  var STREET_NAMES = { preflop: 'プリフロップ', flop: 'フロップ', turn: 'ターン', river: 'リバー' };

  function blindsPair() {
    var parts = save.settings.blinds.split('/').map(Number);
    return { sb: parts[0], bb: parts[1] };
  }

  function renderTitle() {
    $('bankroll-display').textContent = '所持チップ ' + fmt(save.bankroll);
    var s = save.stats;
    $('title-stats').innerHTML = s.hands > 0
      ? '通算 ' + fmt(s.hands) + ' ハンド ・ 勝利 ' + fmt(s.wins) + ' 回 ・ 最大ポット ' + fmt(s.biggestPot) +
        (s.tournaments ? '<br>トーナメント ' + s.tournaments + ' 回参加 ・ 優勝 ' + s.tournamentWins + ' 回' : '')
      : 'CPU 1〜5人と対戦できます。まずはソロプレイからどうぞ。';
  }

  function startSession(mode) {
    ensureAudio(); sfx.click();
    var settings = save.settings;
    var buyin = settings.buyin;
    if (mode === 'cash') {
      if (save.bankroll < buyin) {
        save.bankroll += 100000;
        toast('所持チップが不足していたため、ボーナス100,000を付与しました');
        persist();
      }
      save.bankroll -= buyin;
      persist();
    }
    var blinds = blindsPair();
    var game = new E.Game({ smallBlind: blinds.sb, bigBlind: blinds.bb });
    var cpuCount = settings.cpuCount;
    var slots = SLOT_SETS[cpuCount];
    var roster = CPU.ROSTER.slice();
    // rotate roster so the cast varies between sessions
    var rot = Math.floor(Math.random() * roster.length);
    roster = roster.slice(rot).concat(roster.slice(0, rot));
    var players = [];
    var hero = game.addPlayer({ id: 'hero', name: settings.name || 'あなた', stack: buyin, avatar: settings.avatar });
    hero.slot = 0; hero.isHero = true;
    players.push(hero);
    for (var i = 0; i < cpuCount; i++) {
      var member = roster[i];
      var avatar = member.avatar === settings.avatar ? (member.avatar + 1) % 8 : member.avatar;
      var cpu = game.addPlayer({
        id: 'cpu' + i, name: member.name, stack: buyin,
        isCPU: true, personality: member.personality, avatar: avatar
      });
      cpu.slot = slots[i]; cpu.isHero = false; cpu.profile = member.profile;
      players.push(cpu);
    }
    // seat order around the table = slot order
    game.players.sort(function (a, b) { return a.slot - b.slot; });
    players = game.players;

    sessionSeq++;
    session = {
      id: sessionSeq, mode: mode, game: game, players: players, hero: hero,
      buyin: buyin, baseBlinds: blinds, boardShown: 0, eventCursor: 0,
      tournament: mode === 'tournament'
        ? { level: 1, handsAtLevel: 0, eliminated: [], totalPlayers: players.length }
        : null,
      over: false
    };

    // scene setup
    for (var slot = 0; slot < 6; slot++) Scene.setSeatAvatar(slot, null);
    players.forEach(function (p) {
      Scene.setSeatAvatar(p.slot, p.avatar);
      Scene.setStackChips(p.slot, p.stack);
      Scene.setBetChips(p.slot, 0);
    });
    Scene.setPotChips(0);
    Scene.moveButton(null);
    Scene.clearCards();
    buildSeatLabels();
    $('log').innerHTML = '';
    $('chat-title').textContent = 'CPUチャット';
    $('chat-messages').innerHTML = '';
    chatSystem(mode === 'tournament' ? 'トーナメント開始。全員同額スタートです。' : '着席しました。CPUと対戦します。');
    players.filter(function (p) { return p.isCPU; }).forEach(function (p) {
      logLine(p.name + '（' + CPU.PERSONALITIES[p.personality].label + '）が着席');
    });

    $('title-screen').classList.add('hidden');
    $('topbar').classList.remove('hidden');
    $('hero-panel').classList.remove('hidden');
    $('log').classList.remove('hidden');
    $('mode-label').textContent = MODE_NAMES[mode];
    updateTopInfo();
    updateHeroPanel();
    banner(MODE_NAMES[mode], mode === 'tournament' ? '最後まで残った者が優勝' : 'CPU ' + cpuCount + '人と対戦', 1800);
    startAmbient();
    runHand(session.id);
  }

  function updateTopInfo() {
    if (!session) return;
    var g = session.game;
    var levelText = session.tournament ? ' ・ レベル' + session.tournament.level : '';
    $('blinds-label').textContent = 'ブラインド ' + fmt(g.smallBlind) + ' / ' + fmt(g.bigBlind) + levelText;
    $('hand-label').textContent = 'ハンド #' + Math.max(1, g.handNumber);
    $('pot-amount').textContent = fmt(g.potTotal());
  }
  function updateHeroPanel() {
    if (!session) return;
    $('hero-name').textContent = session.hero.name;
    $('hero-stack').textContent = fmt(session.hero.stack) +
      (session.mode === 'cash' ? '（所持 ' + fmt(save.bankroll) + '）' : '');
    var handEl = $('hero-hand');
    if (save.settings.guide && session.hero.hole.length && !session.hero.folded) {
      var ev = E.evaluate(session.hero.hole.concat(session.game.board));
      var text = '現在の役: ' + ev.name;
      if (session.game.board.length === 3 || session.game.board.length === 4) {
        var suits = [0, 0, 0, 0];
        session.hero.hole.concat(session.game.board).forEach(function (c) { suits[c.s]++; });
        if (Math.max.apply(null, suits) === 4) text += ' ・ フラッシュドロー';
      }
      handEl.textContent = text;
      handEl.classList.remove('hidden');
    } else {
      handEl.classList.add('hidden');
    }
  }

  // ---------------- seat labels ----------------
  var labelEls = {};
  function buildSeatLabels() {
    var container = $('seat-labels');
    container.innerHTML = '';
    labelEls = {};
    session.players.forEach(function (p) {
      if (p.isHero) return;
      var el = document.createElement('div');
      el.className = 'seat-label';
      el.innerHTML = '<div><span class="sname"></span><span class="spersonality"></span></div>' +
        '<div class="sstack"></div><div class="sbet"></div><div class="saction-wrap"></div>';
      container.appendChild(el);
      labelEls[p.id] = el;
    });
    updateLabels();
  }
  function updateLabels() {
    if (!session) return;
    var g = session.game;
    session.players.forEach(function (p) {
      var el = labelEls[p.id];
      if (!el) return;
      el.querySelector('.sname').textContent = p.name;
      el.querySelector('.spersonality').textContent =
        p.isCPU ? CPU.PERSONALITIES[p.personality].label : '';
      el.querySelector('.sstack').textContent = p.sittingOut ? '脱落' : fmt(p.stack);
      el.querySelector('.sbet').textContent = p.bet > 0 ? 'ベット ' + fmt(p.bet) : '';
      var wrap = el.querySelector('.saction-wrap');
      if (p.lastAction && p.inHand) {
        var cls = p.lastAction === 'チェック' ? 'check' :
          p.lastAction === 'コール' ? 'call' :
          p.lastAction === 'フォールド' ? 'fold' : '';
        wrap.innerHTML = '<span class="saction ' + cls + '">' + p.lastAction + '</span>';
      } else wrap.innerHTML = '';
      el.classList.toggle('folded', p.folded || p.sittingOut);
      el.classList.toggle('active', g.actionOn >= 0 && g.players[g.actionOn] === p);
    });
  }
  function positionLabels() {
    if (session) {
      session.players.forEach(function (p) {
        var el = labelEls[p.id];
        if (!el) return;
        var pos = Scene.seatScreenPos(p.slot);
        var lx = Math.max(72, Math.min(window.innerWidth - 72, pos.x));
        // Keep labels clear of the top bar (pot display + buttons on the right)
        var minY = lx > window.innerWidth - 460 ? 124 : 112;
        el.style.left = lx + 'px';
        el.style.top = Math.max(pos.y, minY) + 'px';
        el.style.display = pos.behind ? 'none' : '';
      });
    }
    requestAnimationFrame(positionLabels);
  }

  // ---------------- hand flow ----------------
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms / save.settings.animSpeed); }); }
  function alive(sessionId) { return session && session.id === sessionId && !session.over; }

  function prepareStacks() {
    var s = session;
    if (s.mode === 'tournament') return;
    s.players.forEach(function (p) {
      if (!p.isCPU) return;
      if (p.stack === 0) {
        p.stack = s.buyin;
        logLine(p.name + 'がリバイして復帰');
        chatFrom(p, 'リバイします。まだまだこれから！');
      } else if (p.stack > s.buyin * 4) {
        // keep stakes sane: a runaway CPU pockets the excess between hands
        p.stack = s.buyin * 2;
        logLine(p.name + 'がチップの一部を確保した');
      }
      Scene.setStackChips(p.slot, p.stack);
    });
  }

  function tournamentBlinds(level) {
    var base = session.baseBlinds.bb;
    var mult = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128][Math.min(level - 1, 13)];
    var bb = base * mult;
    return { sb: bb / 2, bb: bb };
  }

  async function runHand(sessionId) {
    var s = session, g = s.game;
    clearTimeout(autoNextTimer);
    $('next-bar').classList.add('hidden');
    $('action-bar').classList.add('hidden');
    prepareStacks();

    if (s.tournament) {
      s.tournament.handsAtLevel++;
      if (s.tournament.handsAtLevel > 8) {
        s.tournament.handsAtLevel = 1;
        s.tournament.level++;
        var blinds = tournamentBlinds(s.tournament.level);
        g.setBlinds(blinds.sb, blinds.bb);
        banner('ブラインド上昇', 'レベル' + s.tournament.level + '： ' + fmt(blinds.sb) + ' / ' + fmt(blinds.bb), 2200);
        sfx.turn();
        await sleep(1200);
        if (!alive(sessionId)) return;
      }
    }

    if (g.eligible().length < 2) { endSession(); return; }
    g.startHand();
    updateTopInfo();
    s.boardShown = 0;
    s.eventCursor = 0;
    save.stats.hands++;
    persist();

    // visuals: button, blinds, deal
    var buttonPlayer = g.players[g.button];
    await Scene.moveButton(buttonPlayer.slot);
    [g.sbSeat, g.bbSeat].forEach(function (seat) {
      var p = g.players[seat];
      Scene.setBetChips(p.slot, p.bet, true);
      Scene.setStackChips(p.slot, p.stack);
    });
    sfx.chips();
    var slotCards = {};
    g.players.forEach(function (p) { if (p.inHand && !p.isHero) slotCards[p.slot] = p.hole; });
    sfx.card();
    await Scene.dealHoleCards(slotCards, s.hero.hole);
    if (!alive(sessionId)) return;
    logLine('--- ハンド #' + g.handNumber + '（ボタン: ' + buttonPlayer.name + '）');
    updateTopInfo(); updateLabels(); updateHeroPanel();
    await processEvents(sessionId); // in case blinds ended the hand
    await turnLoop(sessionId);
  }

  async function turnLoop(sessionId) {
    var s = session, g = s.game;
    while (alive(sessionId) && g.street !== 'complete') {
      var seat = g.actionOn;
      if (seat < 0) break;
      var player = g.players[seat];
      Scene.setActiveSlot(player.slot);
      updateLabels(); updateTopInfo();
      var action;
      if (player.isHero) {
        sfx.turn();
        action = await waitHeroAction(player);
        if (!alive(sessionId)) return;
      } else {
        Scene.reaction(player.slot, 'think');
        var think = CPU.thinkTime(player.personality);
        if (s.hero.folded) think *= 0.45; // fast-forward once hero is out
        await sleep(think);
        if (!alive(sessionId)) return;
        action = CPU.decide(g, seat, { mcIterations: 90 });
      }
      var ev;
      try {
        ev = g.act(seat, action);
      } catch (err) {
        // should not happen; fall back to a safe action rather than freeze
        var legal = g.legalActions(seat);
        ev = g.act(seat, legal.check ? { type: 'check' } : { type: 'fold' });
      }
      await animateAction(player, ev);
      if (!alive(sessionId)) return;
      await processEvents(sessionId);
      updateLabels(); updateTopInfo(); updateHeroPanel();
    }
    Scene.setActiveSlot(null);
    if (alive(sessionId) && g.street === 'complete') await finishHand(sessionId);
  }

  async function animateAction(player, ev) {
    logLine(player.name + ': ' + player.lastAction + (ev.amount ? ' ' + fmt(ev.amount) : ''));
    if (ev.type === 'fold') {
      sfx.fold();
      if (!player.isHero) await Scene.muckSeatCards(player.slot);
      Scene.reaction(player.slot, 'lose');
    } else if (ev.type === 'check') {
      sfx.check();
    } else {
      if (ev.type === 'allin') { sfx.allin(); banner(player.name + ' オールイン！', fmt(player.bet), 1400); }
      else sfx.chips();
      await Scene.setBetChips(player.slot, player.bet, true);
      Scene.setStackChips(player.slot, player.stack);
    }
    updateLabels();
  }

  // street transitions & runouts emitted by the engine
  async function processEvents(sessionId) {
    var s = session, g = s.game;
    while (s.eventCursor < g.events.length) {
      var ev = g.events[s.eventCursor++];
      if (ev.type === 'street') {
        await Scene.collectBetsToPot();
        sfx.chips();
        Scene.setPotChips(g.potTotal());
        s.players.forEach(function (p) { Scene.setStackChips(p.slot, p.stack); });
        banner(STREET_NAMES[ev.street], 'ポット ' + fmt(g.potTotal()), 1300);
        sfx.flip();
        await Scene.showBoard(g.board, s.boardShown);
        s.boardShown = g.board.length;
        updateLabels(); updateTopInfo(); updateHeroPanel();
        if (!alive(sessionId)) return;
        await sleep(260);
      } else if (ev.type === 'uncalledReturn') {
        var p = g.byId(ev.playerId);
        logLine(p.name + 'に未コール分 ' + fmt(ev.amount) + ' を返却');
        Scene.setStackChips(p.slot, p.stack);
      }
    }
  }

  async function finishHand(sessionId) {
    var s = session, g = s.game, result = g.result;
    await processEvents(sessionId);
    await Scene.collectBetsToPot();
    Scene.setPotChips(g.potTotal());
    updateTopInfo();

    var heroWon = (result.payouts[s.hero.id] || 0) > 0;
    var summary = [];
    if (result.showdown) {
      save.stats.showdowns++;
      // reveal remaining hands
      var reveals = [];
      g.players.forEach(function (p) {
        if (!p.isHero && p.inHand && !p.folded && result.hands[p.id])
          reveals.push(Scene.revealSeatCards(p.slot, p.hole));
      });
      sfx.flip();
      await Promise.all(reveals);
      await sleep(650);
    }
    var totalPot = result.pots.reduce(function (sum, pot) { return sum + pot.amount; }, 0);
    if (totalPot > save.stats.biggestPot) save.stats.biggestPot = totalPot;
    if (heroWon) save.stats.wins++;
    persist();

    for (var i = 0; i < result.pots.length; i++) {
      var pot = result.pots[i];
      var winnerNames = pot.winners.map(function (id) { return g.byId(id).name; }).join('、');
      var line = (result.pots.length > 1 ? (i === 0 ? 'メインポット' : 'サイドポット') + ' ' : '') +
        fmt(pot.amount) + ' → ' + winnerNames + (pot.handName ? '（' + pot.handName + '）' : '');
      summary.push(line);
      logLine(line);
      for (var w = 0; w < pot.winners.length; w++) {
        var winner = g.byId(pot.winners[w]);
        Scene.reaction(winner.slot, 'win');
        await Scene.awardPotTo(winner.slot, Math.floor(pot.amount / pot.winners.length));
        Scene.setStackChips(winner.slot, winner.stack);
      }
    }
    g.players.forEach(function (p) {
      if (p.inHand && !p.folded && !(result.payouts[p.id] > 0)) Scene.reaction(p.slot, 'lose');
      Scene.setStackChips(p.slot, p.stack);
    });
    Scene.highlightHeroCards(heroWon);
    if (heroWon) {
      sfx.win();
      Scene.burstConfetti(Scene.tableCenter());
      banner('勝利！', '+' + fmt(result.payouts[s.hero.id]) + (result.showdown && result.hands[s.hero.id] ? '（' + result.hands[s.hero.id].name + '）' : ''), 2600);
    } else if (!s.hero.folded) {
      sfx.lose();
      var mainWinner = g.byId(result.pots[0].winners[0]);
      banner(mainWinner.name + ' の勝利', result.pots[0].handName || '', 2200);
      maybeCpuChat(mainWinner, 'win');
    } else {
      var foldWinner = g.byId(result.pots[0].winners[0]);
      banner(foldWinner.name + ' の勝利', result.pots[0].handName || '全員フォールド', 1900);
    }
    updateLabels(); updateTopInfo(); updateHeroPanel();
    if (!alive(sessionId)) return;

    // tournament eliminations
    if (s.tournament) {
      var eliminatedNow = [];
      g.players.forEach(function (p) {
        if (!p.sittingOut && p.stack === 0) {
          p.sittingOut = true;
          s.tournament.eliminated.push(p);
          eliminatedNow.push(p);
          if (!p.isHero) { Scene.setSeatAvatar(p.slot, null); }
          logLine(p.name + 'が脱落（' + (s.tournament.totalPlayers - s.tournament.eliminated.length + 1) + '位）');
        }
      });
      updateLabels();
      var remaining = g.players.filter(function (p) { return !p.sittingOut; });
      if (s.hero.sittingOut || remaining.length <= 1) {
        await sleep(1400);
        endTournament(remaining[0]);
        return;
      }
      if (eliminatedNow.length) {
        banner(eliminatedNow.map(function (p) { return p.name; }).join('、') + ' 脱落',
          '残り' + remaining.length + '人', 2000);
        await sleep(1100);
      }
    }

    // between-hands bar
    $('next-summary').innerHTML = summary.join('<br>');
    var heroBroke = s.hero.stack === 0;
    $('btn-rebuy').classList.toggle('hidden', !heroBroke || s.mode === 'tournament');
    $('btn-rebuy').textContent = s.mode === 'cash'
      ? 'リバイ（' + fmt(s.buyin) + '）' : 'リバイして続ける';
    $('btn-next-hand').classList.toggle('hidden', heroBroke);
    $('next-bar').classList.remove('hidden');
    if (!heroBroke) {
      autoNextTimer = setTimeout(function () {
        if (alive(sessionId)) runHand(sessionId);
      }, 6500 / save.settings.animSpeed);
    }
  }

  function endTournament(champion) {
    var s = session;
    save.stats.tournaments++;
    var heroRank;
    if (champion && champion.isHero) {
      heroRank = 1;
      save.stats.tournamentWins++;
    } else {
      var elimIndex = s.tournament.eliminated.indexOf(s.hero);
      heroRank = elimIndex >= 0
        ? s.tournament.totalPlayers - elimIndex
        : s.game.players.filter(function (p) { return !p.sittingOut; }).length;
    }
    persist();
    s.over = true;
    var rows = '';
    var ranked = [];
    if (champion) ranked.push({ p: champion, rank: 1 });
    s.tournament.eliminated.slice().reverse().forEach(function (p, i) {
      ranked.push({ p: p, rank: i + 2 });
    });
    ranked.sort(function (a, b) { return a.rank - b.rank; });
    ranked.forEach(function (entry) {
      rows += '<tr><td>' + entry.rank + '位</td><td>' + escapeHtml(entry.p.name) +
        (entry.p.isHero ? '（あなた）' : '') + '</td><td class="num">' + fmt(entry.p.stack) + '</td></tr>';
    });
    if (champion && champion.isHero) { sfx.win(); Scene.burstConfetti(Scene.tableCenter()); }
    openModal('トーナメント結果',
      '<p style="text-align:center;font-size:20px;font-weight:800;color:#ffd98a">' +
      (heroRank === 1 ? '🏆 優勝！' : heroRank + '位でした') + '</p>' +
      '<table class="standings"><tr><th>順位</th><th>プレイヤー</th><th style="text-align:right">チップ</th></tr>' + rows + '</table>' +
      '<div class="modal-actions"><button class="primary-btn" id="btn-back-title">タイトルへ戻る</button></div>');
    $('btn-back-title').addEventListener('click', function () { closeModal(); leaveToTitle(true); });
  }

  function endSession() {
    toast('対戦相手がいなくなりました');
    leaveToTitle(true);
  }

  function leaveToTitle(skipCashOut) {
    if (window.VelvetOnline && VelvetOnline.isActive()) VelvetOnline.leave();
    var s = session;
    clearTimeout(autoNextTimer);
    if (s && !skipCashOut && s.mode === 'cash') {
      save.bankroll += s.hero.stack;
      persist();
      toast('離席しました。所持チップ ' + fmt(save.bankroll));
    }
    sessionSeq++;
    session = null;
    heroActionResolve = null;
    stopAmbient();
    $('topbar').classList.add('hidden');
    $('hero-panel').classList.add('hidden');
    $('action-bar').classList.add('hidden');
    $('next-bar').classList.add('hidden');
    $('log').classList.add('hidden');
    $('seat-labels').innerHTML = '';
    $('guide-panel').classList.add('hidden');
    $('title-screen').classList.remove('hidden');
    renderTitle();
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------------- hero action UI ----------------
  var raiseState = { min: 0, max: 0, value: 0, open: false };
  function waitHeroAction(player) {
    return new Promise(function (resolve) {
      heroActionResolve = resolve;
      showActionBar(player);
    });
  }
  function showActionBar(player) {
    var g = session.game;
    var legal = g.legalActions(g.players.indexOf(player));
    raiseState.open = false;
    $('raise-panel').classList.add('hidden');
    $('action-bar').classList.remove('hidden');
    $('next-bar').classList.add('hidden');

    var foldBtn = $('btn-fold'), callBtn = $('btn-check-call'),
        raiseBtn = $('btn-raise'), allinBtn = $('btn-allin');
    foldBtn.disabled = false;
    callBtn.disabled = !(legal.check || legal.call > 0);
    callBtn.textContent = legal.check ? 'チェック' : 'コール ' + fmt(legal.call);
    raiseBtn.disabled = !legal.canRaise;
    raiseBtn.textContent = g.currentBet === 0 ? 'ベット' : 'レイズ';
    raiseBtn.classList.remove('confirm');
    allinBtn.disabled = player.stack <= 0;
    allinBtn.textContent = 'オールイン ' + fmt(legal.allInTo);

    raiseState.min = legal.minRaiseTo;
    raiseState.max = legal.maxRaiseTo;
    raiseState.value = Math.min(legal.maxRaiseTo,
      Math.max(legal.minRaiseTo, g.currentBet === 0 ? g.bigBlind * 3 : g.currentBet * 2.5));
    raiseState.value = Math.round(raiseState.value / 10) * 10;
    syncRaiseUI();

    var hint = '';
    if (save.settings.guide) {
      var ev = E.evaluate(player.hole.concat(g.board));
      hint = '現在の役: ' + ev.name;
      if (legal.toCall > 0) {
        var odds = Math.round(legal.toCall / (g.potTotal() + legal.toCall) * 100);
        hint += ' ・ コール額 ' + fmt(legal.toCall) + '（ポットオッズ約' + odds + '%）';
      } else hint += ' ・ チェックできます';
    }
    $('action-hint').textContent = hint;
    updateHeroPanel();
  }
  function syncRaiseUI() {
    var slider = $('raise-slider');
    var range = raiseState.max - raiseState.min;
    slider.value = range > 0 ? Math.round((raiseState.value - raiseState.min) / range * 1000) : 1000;
    slider.max = 1000;
    $('raise-amount').textContent = fmt(raiseState.value);
    var g = session && session.game;
    if (g && raiseState.open) {
      $('btn-raise').textContent = (g.currentBet === 0 ? 'ベット ' : 'レイズ ') + fmt(raiseState.value) + ' 確定';
    }
  }
  function submitHeroAction(action) {
    if (!heroActionResolve) return;
    var resolve = heroActionResolve;
    heroActionResolve = null;
    Scene.shiftHeroCards(0);
    $('action-bar').classList.add('hidden');
    resolve(action);
  }
  $('btn-fold').addEventListener('click', function () { if (window.VelvetOnline && VelvetOnline.isActive()) return; sfx.click(); submitHeroAction({ type: 'fold' }); });
  $('btn-check-call').addEventListener('click', function () {
    if (window.VelvetOnline && VelvetOnline.isActive()) return;
    if (!session) return;
    var g = session.game;
    var legal = g.legalActions(g.players.indexOf(session.hero));
    sfx.click();
    submitHeroAction(legal.check ? { type: 'check' } : { type: 'call' });
  });
  $('btn-allin').addEventListener('click', function () { if (window.VelvetOnline && VelvetOnline.isActive()) return; submitHeroAction({ type: 'allin' }); });
  $('btn-raise').addEventListener('click', function () {
    if (window.VelvetOnline && VelvetOnline.isActive()) return;
    if (!raiseState.open) {
      raiseState.open = true;
      $('raise-panel').classList.remove('hidden');
      Scene.shiftHeroCards(-0.8);
      $('btn-raise').classList.add('confirm');
      sfx.click();
      syncRaiseUI();
      return;
    }
    submitHeroAction(raiseState.value >= raiseState.max
      ? { type: 'allin' } : { type: 'raise', raiseTo: raiseState.value });
  });
  $('raise-slider').addEventListener('input', function (ev) {
    if (window.VelvetOnline && VelvetOnline.isActive()) return;
    var k = Number(ev.target.value) / 1000;
    var step = session ? Math.max(10, session.game.smallBlind) : 10;
    raiseState.value = Math.round((raiseState.min + (raiseState.max - raiseState.min) * k) / step) * step;
    raiseState.value = Math.max(raiseState.min, Math.min(raiseState.max, raiseState.value));
    syncRaiseUI();
  });
  function stepRaise(dir) {
    if (window.VelvetOnline && VelvetOnline.isActive()) return;
    var step = session ? Math.max(10, session.game.bigBlind) : 100;
    raiseState.value = Math.max(raiseState.min, Math.min(raiseState.max, raiseState.value + dir * step));
    sfx.click(); syncRaiseUI();
  }
  $('raise-minus').addEventListener('click', function () { stepRaise(-1); });
  $('raise-plus').addEventListener('click', function () { stepRaise(1); });
  document.querySelectorAll('.quick-bet').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (window.VelvetOnline && VelvetOnline.isActive()) return;
      if (!session) return;
      var g = session.game;
      var legal = g.legalActions(g.players.indexOf(session.hero));
      var target = g.currentBet + (g.potTotal() + legal.toCall) * Number(btn.dataset.frac);
      raiseState.value = Math.max(raiseState.min, Math.min(raiseState.max, Math.round(target / 10) * 10));
      sfx.click(); syncRaiseUI();
    });
  });

  $('btn-next-hand').addEventListener('click', function () {
    if (window.VelvetOnline && VelvetOnline.isActive()) return;
    if (!session) return;
    sfx.click();
    runHand(session.id);
  });
  $('btn-rebuy').addEventListener('click', function () {
    if (window.VelvetOnline && VelvetOnline.isActive()) return;
    if (!session) return;
    var s = session;
    if (s.mode === 'cash') {
      if (save.bankroll < s.buyin) {
        save.bankroll += 100000;
        toast('ボーナス100,000を付与しました');
      }
      save.bankroll -= s.buyin;
      persist();
    }
    s.hero.stack = s.buyin;
    Scene.setStackChips(0, s.hero.stack);
    updateHeroPanel();
    sfx.chips();
    runHand(s.id);
  });
  $('btn-leave').addEventListener('click', function () { if (window.VelvetOnline && VelvetOnline.isActive()) return; sfx.click(); leaveToTitle(false); });

  // ---------------- chat ----------------
  function chatAppend(who, text, cls) {
    var box = $('chat-messages');
    var div = document.createElement('div');
    div.className = 'chat-msg ' + (cls || '');
    if (who) {
      var whoEl = document.createElement('span');
      whoEl.className = 'who'; whoEl.textContent = who;
      div.appendChild(whoEl);
    }
    div.appendChild(document.createTextNode(text));
    box.appendChild(div);
    while (box.children.length > 60) box.removeChild(box.children[0]);
    box.scrollTop = box.scrollHeight;
  }
  function chatSystem(text) { chatAppend(null, text, 'system'); }
  function chatFrom(player, text) { chatAppend(player.name, text); }
  function maybeCpuChat(player, kind) {
    if (!player || !player.isCPU || Math.random() > 0.55) return;
    var lines = CPU.CHAT_LINES[kind] || CPU.CHAT_LINES.nice;
    var line = lines[Math.floor(Math.random() * lines.length)];
    setTimeout(function () { if (session) chatFrom(player, line); }, 700 + Math.random() * 900);
  }
  function sendChat(text) {
    text = (text || '').trim();
    if (!text) return;
    if (window.VelvetOnline && VelvetOnline.isActive()) {
      VelvetOnline.sendChat(text);
      $('chat-input').value = '';
      return;
    }
    chatAppend(save.settings.name || 'あなた', text, 'me');
    $('chat-input').value = '';
    if (!session) return;
    var cpus = session.players.filter(function (p) { return p.isCPU && !p.sittingOut; });
    if (cpus.length && Math.random() < 0.8) {
      var responder = cpus[Math.floor(Math.random() * cpus.length)];
      var kind = /ナイス|すごい|上手/.test(text) ? 'thanks'
        : /よろしく/.test(text) ? 'greeting'
        : /勝負/.test(text) ? 'nice' : 'greeting';
      maybeCpuChat(responder, kind);
    }
  }
  $('chat-send').addEventListener('click', function () { sendChat($('chat-input').value); });
  $('chat-input').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') sendChat($('chat-input').value);
  });
  document.querySelectorAll('#chat-quick button').forEach(function (btn) {
    btn.addEventListener('click', function () { sfx.click(); sendChat(btn.dataset.msg); });
  });

  // ---------------- guide ----------------
  function renderGuide() {
    var rankings = [
      ['ロイヤルフラッシュ', 'A K Q J 10 同じスート'],
      ['ストレートフラッシュ', '同じスートで5枚連続'],
      ['フォーカード', '同じ数字4枚'],
      ['フルハウス', '3枚+2枚の組み合わせ'],
      ['フラッシュ', '同じスート5枚'],
      ['ストレート', '数字が5枚連続（A-2-3-4-5も可）'],
      ['スリーカード', '同じ数字3枚'],
      ['ツーペア', 'ペアが2組'],
      ['ワンペア', '同じ数字2枚'],
      ['ハイカード', '役なし。一番大きい数字で勝負']
    ];
    $('guide-rankings').innerHTML = rankings.map(function (r) {
      return '<li>' + r[0] + '<span class="ex">' + r[1] + '</span></li>';
    }).join('');
    updateGuideCurrent();
  }
  function updateGuideCurrent() {
    var el = $('guide-current');
    if (session && session.hero.hole.length && !session.hero.folded) {
      var ev = E.evaluate(session.hero.hole.concat(session.game.board));
      el.innerHTML = 'あなたの手札: <strong>' +
        session.hero.hole.map(E.cardLabel).join(' ') + '</strong><br>現在の役: <strong>' + ev.name + '</strong>' +
        (session.game.board.length < 5 ? '<br>場のカードが増えると役が変わることがあります。' : '');
    } else {
      el.textContent = 'ハンドが始まると、あなたの現在の役をここに表示します。';
    }
  }

  // ---------------- settings / modals ----------------
  function avatarPickerHtml(selected) {
    return '<div class="avatar-picker">' + Scene.AVATAR_PRESETS.map(function (preset, i) {
      var skin = '#' + preset.skin.toString(16).padStart(6, '0');
      var suit = '#' + preset.suit.toString(16).padStart(6, '0');
      return '<button class="avatar-option' + (i === selected ? ' selected' : '') + '" data-avatar="' + i + '">' +
        '<div class="face" style="background:linear-gradient(180deg,' + skin + ' 55%,' + suit + ' 56%)"></div>' +
        preset.name + '</button>';
    }).join('') + '</div>';
  }
  function openSettings() {
    var s = save.settings;
    openModal('設定',
      '<div class="setting-row"><label>プレイヤー名</label>' +
      '<input type="text" id="set-name" maxlength="12" value="' + escapeHtml(s.name) + '"></div>' +
      '<div class="setting-row"><label>アバター<span class="hint">袖の色と席の見た目に反映</span></label></div>' +
      avatarPickerHtml(s.avatar) +
      '<div class="setting-row"><label>CPUの人数<span class="hint">次の対戦から反映</span></label>' +
      '<select id="set-cpu">' + [1,2,3,4,5].map(function (n) {
        return '<option value="' + n + '"' + (n === s.cpuCount ? ' selected' : '') + '>' + n + '人</option>';
      }).join('') + '</select></div>' +
      '<div class="setting-row"><label>初期チップ（バイイン）<span class="hint">次の対戦から反映</span></label>' +
      '<select id="set-buyin">' + [5000,10000,20000,50000].map(function (n) {
        return '<option value="' + n + '"' + (n === s.buyin ? ' selected' : '') + '>' + fmt(n) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="setting-row"><label>ブラインド<span class="hint">次の対戦から反映</span></label>' +
      '<select id="set-blinds">' + ['25/50','50/100','100/200','250/500'].map(function (b) {
        return '<option value="' + b + '"' + (b === s.blinds ? ' selected' : '') + '>' + b.replace('/', ' / ') + '</option>';
      }).join('') + '</select></div>' +
      '<div class="setting-row"><label>カジノ会場</label>' +
      '<select id="set-venue">' +
      '<option value="hotel"' + (s.venue === 'hotel' ? ' selected' : '') + '>高級ホテル風</option>' +
      '<option value="vegas"' + (s.venue === 'vegas' ? ' selected' : '') + '>ラスベガス風</option>' +
      '</select></div>' +
      '<div class="setting-row"><label>初心者ガイド</label>' +
      '<span class="switch"><input type="checkbox" id="set-guide"' + (s.guide ? ' checked' : '') + '><span class="track"></span></span></div>' +
      '<div class="setting-row"><label>サウンド</label>' +
      '<span class="switch"><input type="checkbox" id="set-sound"' + (s.sound ? ' checked' : '') + '><span class="track"></span></span></div>' +
      '<div class="setting-row"><label>画質<span class="hint">動作が重い場合は軽量に</span></label>' +
      '<select id="set-quality">' +
      '<option value="low"' + (s.quality === 'low' ? ' selected' : '') + '>軽量</option>' +
      '<option value="balanced"' + (s.quality === 'balanced' ? ' selected' : '') + '>標準</option>' +
      '<option value="high"' + (s.quality === 'high' ? ' selected' : '') + '>高画質</option>' +
      '</select></div>' +
      '<div class="setting-row"><label>演出の速さ</label>' +
      '<select id="set-speed">' +
      '<option value="0.7"' + (s.animSpeed === 0.7 ? ' selected' : '') + '>ゆっくり</option>' +
      '<option value="1"' + (s.animSpeed === 1 ? ' selected' : '') + '>標準</option>' +
      '<option value="1.6"' + (s.animSpeed === 1.6 ? ' selected' : '') + '>速い</option>' +
      '</select></div>' +
      '<div class="setting-row"><label>戦績とチップ<span class="hint">フレンドと設定は残ります</span></label>' +
      '<button class="secondary-btn" id="set-reset">初期化する</button></div>' +
      '<div class="modal-actions"><button class="primary-btn" id="set-save">保存する</button></div>');
    $('set-reset').addEventListener('click', function () { sfx.click(); confirmResetProgress(); });
    var chosenAvatar = s.avatar;
    document.querySelectorAll('.avatar-option').forEach(function (btn) {
      btn.addEventListener('click', function () {
        chosenAvatar = Number(btn.dataset.avatar);
        document.querySelectorAll('.avatar-option').forEach(function (b) { b.classList.remove('selected'); });
        btn.classList.add('selected');
        sfx.click();
      });
    });
    $('set-save').addEventListener('click', function () {
      s.name = $('set-name').value.trim() || 'あなた';
      s.avatar = chosenAvatar;
      s.cpuCount = Number($('set-cpu').value);
      s.buyin = Number($('set-buyin').value);
      s.blinds = $('set-blinds').value;
      s.venue = $('set-venue').value;
      s.guide = $('set-guide').checked;
      s.sound = $('set-sound').checked;
      s.animSpeed = Number($('set-speed').value);
      s.quality = $('set-quality').value;
      persist();
      Scene.setVenue(s.venue);
      Scene.setAnimSpeed(s.animSpeed);
      Scene.setQuality(s.quality);
      updateSoundButton();
      if (session) {
        session.hero.name = s.name;
        Scene.setSeatAvatar(0, s.avatar);
        updateHeroPanel(); updateLabels();
      }
      if (s.sound) { ensureAudio(); if (session) startAmbient(); } else stopAmbient();
      closeModal();
      toast('設定を保存しました');
      sfx.click();
    });
  }
  function confirmResetProgress() {
    openModal('戦績とチップの初期化',
      '<p>所持チップを <strong>100,000</strong> に戻し、戦績（通算ハンド・勝利・最大ポット・トーナメント記録）をすべて0にします。</p>' +
      '<p style="margin-top:10px;color:#cbbf9e;font-size:12px">フレンド登録、プレイヤー名、アバター、音や画質などの設定、サーバーURLは消えません。この操作は元に戻せません。</p>' +
      '<div class="modal-actions">' +
      '<button class="secondary-btn" id="reset-cancel">やめる</button>' +
      '<button class="primary-btn" id="reset-do">初期化する</button></div>');
    $('reset-cancel').addEventListener('click', function () { sfx.click(); openStats(); });
    $('reset-do').addEventListener('click', function () {
      save.bankroll = 100000;
      save.stats = { hands: 0, wins: 0, showdowns: 0, biggestPot: 0, tournaments: 0, tournamentWins: 0 };
      persist();
      renderTitle();
      closeModal();
      toast('戦績とチップを初期化しました');
      sfx.click();
    });
  }
  function openStats() {
    var s = save.stats;
    var winRate = s.hands ? Math.round(s.wins / s.hands * 100) : 0;
    openModal('戦績',
      '<table class="standings">' +
      '<tr><td>所持チップ</td><td class="num">' + fmt(save.bankroll) + '</td></tr>' +
      '<tr><td>通算ハンド数</td><td class="num">' + fmt(s.hands) + '</td></tr>' +
      '<tr><td>勝利ハンド</td><td class="num">' + fmt(s.wins) + '（' + winRate + '%）</td></tr>' +
      '<tr><td>ショーダウン到達</td><td class="num">' + fmt(s.showdowns) + '</td></tr>' +
      '<tr><td>最大ポット</td><td class="num">' + fmt(s.biggestPot) + '</td></tr>' +
      '<tr><td>トーナメント</td><td class="num">' + s.tournaments + '回参加 / 優勝' + s.tournamentWins + '回</td></tr>' +
      '</table>' +
      '<p style="margin-top:12px;color:#cbbf9e;font-size:12px">戦績と所持チップはこの端末に保存されます。アプリを削除すると消えます。</p>' +
      '<div class="modal-actions"><button class="secondary-btn" id="stats-reset">戦績とチップを初期化</button></div>');
    $('stats-reset').addEventListener('click', function () { sfx.click(); confirmResetProgress(); });
  }
  function openHowto() {
    openModal('遊び方',
      '<p>テキサスホールデムは、手札2枚と場の共通カード5枚、合計7枚から最強の5枚を作るポーカーです。</p>' +
      '<h3>進行</h3><p>ブラインド（強制ベット）→ 手札配布 → ベット → フロップ（3枚公開）→ ベット → ターン（4枚目）→ ベット → リバー（5枚目）→ ベット → ショーダウン。</p>' +
      '<h3>勝ち方</h3><p>ショーダウンで一番強い役を作るか、相手全員をフォールドさせればポットを獲得できます。オールインが絡むとサイドポットが作られ、賭けた額の範囲で競います。</p>' +
      '<h3>モード</h3><p><strong>ソロプレイ</strong>：CPUと気軽に対戦。<br><strong>キャッシュゲーム</strong>：所持チップから参加し、離席時に持ち帰れます。<br><strong>トーナメント</strong>：全員同額、ブラインドが上がり続け、最後の1人が優勝です。</p>' +
      '<p>ゲーム内チップのみで、実際のお金を賭ける機能はありません。</p>');
  }
  function openOnline() {
    if (window.VelvetOnline) { VelvetOnline.open(); return; }
    openModal('オンライン対戦について',
      '<p><span class="phase-tag">Phase 2 で実装予定</span></p>' +
      '<p>家族や友人と、それぞれのスマホから同じ卓を囲んで対戦できるように開発中です。現在のバージョンでは、まず正式ルール・3D卓・CPU対戦を完成させています。</p>' +
      '<h3>実装予定の内容</h3>' +
      '<p>・プライベートルーム（6桁ルーム番号／QRコードで参加）<br>' +
      '・人間＋CPUの混合対戦<br>' +
      '・フレンド登録と招待<br>' +
      '・テキストチャット<br>' +
      '・切断しても同じ席に戻れる再接続</p>' +
      '<h3>公平性について</h3>' +
      '<p>手札・山札・勝敗はサーバー側で管理し、自分の手札以外は端末に送られない設計にします。サーバーの準備ができ次第、このボタンからルームを作成・参加できるようになります。</p>' +
      '<div class="modal-actions"><button class="primary-btn" id="online-solo">まずソロで遊ぶ</button></div>');
    $('online-solo').addEventListener('click', function () { closeModal(); startSession('solo'); });
  }
  function openMenu() {
    openModal('メニュー',
      '<div class="modal-actions" style="justify-content:flex-start;flex-direction:column;align-items:stretch">' +
      '<button class="secondary-btn" id="menu-settings">設定</button>' +
      '<button class="secondary-btn" id="menu-guide">初心者ガイド</button>' +
      '<button class="secondary-btn" id="menu-stats">戦績</button>' +
      '<button class="secondary-btn" id="menu-leave">離席してタイトルへ戻る' +
      (session && session.mode === 'cash' ? '（チップを持ち帰る）' : '') + '</button>' +
      '</div>');
    $('menu-settings').addEventListener('click', openSettings);
    $('menu-guide').addEventListener('click', function () {
      closeModal(); renderGuide(); $('guide-panel').classList.remove('hidden');
    });
    $('menu-stats').addEventListener('click', openStats);
    $('menu-leave').addEventListener('click', function () { closeModal(); leaveToTitle(false); });
  }

  // ---------------- bindings & init ----------------
  function updateSoundButton() {
    $('btn-sound').textContent = save.settings.sound ? '🔊' : '🔇';
  }
  document.querySelectorAll('.mode-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (btn.dataset.mode === 'online') { ensureAudio(); sfx.click(); openOnline(); }
      else startSession(btn.dataset.mode);
    });
  });
  $('btn-settings').addEventListener('click', function () { ensureAudio(); openSettings(); });
  $('btn-stats').addEventListener('click', function () { ensureAudio(); openStats(); });
  $('btn-howto').addEventListener('click', function () { ensureAudio(); openHowto(); });
  $('btn-guide').addEventListener('click', function () {
    renderGuide();
    $('guide-panel').classList.toggle('hidden');
    $('chat-panel').classList.add('hidden');
  });
  $('btn-chat').addEventListener('click', function () {
    $('chat-panel').classList.toggle('hidden');
    $('guide-panel').classList.add('hidden');
    var box = $('chat-messages');
    box.scrollTop = box.scrollHeight;
  });
  $('btn-sound').addEventListener('click', function () {
    save.settings.sound = !save.settings.sound;
    persist(); updateSoundButton();
    if (save.settings.sound) { ensureAudio(); sfx.click(); if (session) startAmbient(); }
    else stopAmbient();
  });
  $('btn-menu').addEventListener('click', openMenu);

  function checkOrientation() {
    var portrait = window.innerHeight > window.innerWidth;
    $('rotate-hint').classList.toggle('hidden', !portrait);
  }
  window.addEventListener('resize', checkOrientation);

  Scene.init($('scene'));
  Scene.setVenue(save.settings.venue);
  Scene.setAnimSpeed(save.settings.animSpeed);
  Scene.setQuality(save.settings.quality || 'balanced');
  // title backdrop: a dressed table with the full cast seated
  var backdropSlots = [1, 2, 3, 4, 5];
  backdropSlots.forEach(function (slot, i) {
    Scene.setSeatAvatar(slot, CPU.ROSTER[i].avatar);
    Scene.setStackChips(slot, 10000);
  });
  Scene.setSeatAvatar(0, save.settings.avatar);
  Scene.setStackChips(0, 10000);
  Scene.setPotChips(2400);
  Scene.moveButton(3);
  updateSoundButton();
  renderTitle();
  renderGuide();
  checkOrientation();
  requestAnimationFrame(positionLabels);
})();
