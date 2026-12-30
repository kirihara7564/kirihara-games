/*
 * VELVET ROYAL - Texas Hold'em engine (pure JS, no DOM).
 * Shared by the browser client and (Phase 2) the authoritative server.
 * Cards: { r: 2..14 (11=J,12=Q,13=K,14=A), s: 0..3 (spades,hearts,diamonds,clubs) }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VelvetEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SUITS = ['♠', '♥', '♦', '♣'];
  var RANK_LABEL = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  var CATEGORY_NAMES = [
    'ハイカード', 'ワンペア', 'ツーペア', 'スリーカード', 'ストレート',
    'フラッシュ', 'フルハウス', 'フォーカード', 'ストレートフラッシュ'
  ];

  function cardLabel(c) { return (RANK_LABEL[c.r] || String(c.r)) + SUITS[c.s]; }

  function makeDeck() {
    var deck = [];
    for (var s = 0; s < 4; s++) for (var r = 2; r <= 14; r++) deck.push({ r: r, s: s });
    return deck;
  }

  function shuffle(deck, rng) {
    rng = rng || Math.random;
    for (var i = deck.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = deck[i]; deck[i] = deck[j]; deck[j] = t;
    }
    return deck;
  }

  // Evaluate exactly 5 cards -> {category, tiebreak:[...]}
  function evaluate5(cards) {
    var ranks = cards.map(function (c) { return c.r; }).sort(function (a, b) { return b - a; });
    var flush = cards.every(function (c) { return c.s === cards[0].s; });
    var uniq = [];
    ranks.forEach(function (r) { if (uniq.indexOf(r) < 0) uniq.push(r); });
    var straightHigh = 0;
    if (uniq.length === 5) {
      if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
      else if (uniq[0] === 14 && uniq[1] === 5 && uniq[4] === 2) straightHigh = 5; // wheel
    }
    // groups sorted by count desc, then rank desc
    var counts = {};
    ranks.forEach(function (r) { counts[r] = (counts[r] || 0) + 1; });
    var groups = Object.keys(counts).map(function (r) {
      return { r: Number(r), n: counts[r] };
    }).sort(function (a, b) { return b.n - a.n || b.r - a.r; });
    var groupRanks = groups.map(function (g) { return g.r; });

    if (straightHigh && flush) return { category: 8, tiebreak: [straightHigh] };
    if (groups[0].n === 4) return { category: 7, tiebreak: groupRanks };
    if (groups[0].n === 3 && groups[1].n === 2) return { category: 6, tiebreak: groupRanks };
    if (flush) return { category: 5, tiebreak: ranks };
    if (straightHigh) return { category: 4, tiebreak: [straightHigh] };
    if (groups[0].n === 3) return { category: 3, tiebreak: groupRanks };
    if (groups[0].n === 2 && groups[1].n === 2) return { category: 2, tiebreak: groupRanks };
    if (groups[0].n === 2) return { category: 1, tiebreak: groupRanks };
    return { category: 0, tiebreak: ranks };
  }

  function compareEval(a, b) {
    if (a.category !== b.category) return a.category - b.category;
    var n = Math.max(a.tiebreak.length, b.tiebreak.length);
    for (var i = 0; i < n; i++) {
      var d = (a.tiebreak[i] || 0) - (b.tiebreak[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  // Best 5 of 5..7 cards. Returns eval plus the chosen 5 cards.
  function evaluate(cards) {
    if (cards.length < 5) return evaluatePartial(cards);
    var best = null, bestCards = null;
    var idx = cards.map(function (_, i) { return i; });
    // choose combinations to drop
    var combos = [];
    if (cards.length === 5) combos = [idx];
    else if (cards.length === 6) {
      for (var i = 0; i < 6; i++) combos.push(idx.filter(function (x) { return x !== i; }));
    } else {
      for (var a = 0; a < 7; a++) for (var b = a + 1; b < 7; b++)
        combos.push(idx.filter(function (x) { return x !== a && x !== b; }));
    }
    combos.forEach(function (combo) {
      var five = combo.map(function (i) { return cards[i]; });
      var ev = evaluate5(five);
      if (!best || compareEval(ev, best) > 0) { best = ev; bestCards = five; }
    });
    best.cards = bestCards;
    best.name = CATEGORY_NAMES[best.category];
    if (best.category === 8 && best.tiebreak[0] === 14) best.name = 'ロイヤルフラッシュ';
    return best;
  }

  // For the beginner guide before the flop is complete (2..4 cards known).
  function evaluatePartial(cards) {
    var counts = {};
    cards.forEach(function (c) { counts[c.r] = (counts[c.r] || 0) + 1; });
    var groups = Object.keys(counts).map(function (r) {
      return { r: Number(r), n: counts[r] };
    }).sort(function (a, b) { return b.n - a.n || b.r - a.r; });
    var cat = 0;
    if (groups[0].n === 4) cat = 7;
    else if (groups[0].n === 3) cat = 3;
    else if (groups[0].n === 2 && groups[1] && groups[1].n === 2) cat = 2;
    else if (groups[0].n === 2) cat = 1;
    var ev = { category: cat, tiebreak: groups.map(function (g) { return g.r; }), cards: cards.slice() };
    ev.name = CATEGORY_NAMES[cat];
    return ev;
  }

  /*
   * Betting game. Players keep seats; stacks persist between hands.
   * Events are appended to game.events so a client/server can animate or sync.
   */
  function Game(opts) {
    opts = opts || {};
    this.smallBlind = opts.smallBlind || 50;
    this.bigBlind = opts.bigBlind || 100;
    this.rng = opts.rng || Math.random;
    this.players = [];           // seat order = array order
    this.button = -1;
    this.handNumber = 0;
    this.street = 'idle';        // preflop|flop|turn|river|showdown|complete
    this.board = [];
    this.deck = [];
    this.currentBet = 0;
    this.lastRaiseSize = this.bigBlind;
    this.actionOn = -1;
    this.events = [];
    this.result = null;          // filled at hand end
    this.log = [];
  }

  Game.prototype.setBlinds = function (sb, bb) {
    this.smallBlind = sb; this.bigBlind = bb;
  };

  Game.prototype.addPlayer = function (p) {
    var player = {
      id: p.id, name: p.name || p.id, stack: p.stack || 0,
      isCPU: !!p.isCPU, personality: p.personality || null,
      avatar: p.avatar || 0, sittingOut: !!p.sittingOut,
      hole: [], folded: true, allIn: false, bet: 0, committed: 0,
      acted: false, mayRaise: true, inHand: false, lastAction: null
    };
    this.players.push(player);
    return player;
  };

  Game.prototype.removePlayer = function (id) {
    this.players = this.players.filter(function (p) { return p.id !== id; });
  };

  Game.prototype.byId = function (id) {
    for (var i = 0; i < this.players.length; i++)
      if (this.players[i].id === id) return this.players[i];
    return null;
  };

  Game.prototype.eligible = function () {
    return this.players.filter(function (p) { return !p.sittingOut && p.stack > 0; });
  };

  Game.prototype.potTotal = function () {
    return this.players.reduce(function (sum, p) { return sum + p.committed; }, 0);
  };

  // next seat index (in players array) satisfying pred, starting after `from`
  Game.prototype.nextSeat = function (from, pred) {
    var n = this.players.length;
    for (var k = 1; k <= n; k++) {
      var i = ((from + k) % n + n) % n;
      if (pred(this.players[i], i)) return i;
    }
    return -1;
  };

  Game.prototype.emit = function (ev) { this.events.push(ev); return ev; };

  Game.prototype.startHand = function () {
    var elig = this.eligible();
    if (elig.length < 2) throw new Error('プレイヤーが2人未満です');
    this.events = [];
    this.result = null;
    this.handNumber++;
    this.board = [];
    this.currentBet = 0;
    this.lastRaiseSize = this.bigBlind;
    this.players.forEach(function (p) {
      p.hole = []; p.bet = 0; p.committed = 0; p.allIn = false;
      p.acted = false; p.mayRaise = true; p.lastAction = null;
      p.inHand = !p.sittingOut && p.stack > 0;
      p.folded = !p.inHand;
    });
    // rotate button to next eligible seat
    this.button = this.nextSeat(this.button, function (p) { return p.inHand; });
    var inHand = this.players.filter(function (p) { return p.inHand; });
    var headsUp = inHand.length === 2;
    var sbSeat, bbSeat;
    if (headsUp) {
      sbSeat = this.button;
      bbSeat = this.nextSeat(this.button, function (p) { return p.inHand; });
    } else {
      sbSeat = this.nextSeat(this.button, function (p) { return p.inHand; });
      bbSeat = this.nextSeat(sbSeat, function (p) { return p.inHand; });
    }
    this.sbSeat = sbSeat; this.bbSeat = bbSeat;
    this.deck = shuffle(makeDeck(), this.rng);
    // deal two rounds starting left of button
    var order = [];
    var seat = this.button;
    for (var k = 0; k < inHand.length; k++) {
      seat = this.nextSeat(seat, function (p) { return p.inHand; });
      order.push(seat);
    }
    for (var round = 0; round < 2; round++)
      order.forEach(function (s) { this.players[s].hole.push(this.deck.pop()); }, this);
    this.emit({ type: 'handStart', handNumber: this.handNumber, button: this.button, sbSeat: sbSeat, bbSeat: bbSeat });
    this.postBlind(sbSeat, this.smallBlind, 'SB');
    this.postBlind(bbSeat, this.bigBlind, 'BB');
    this.currentBet = Math.max.apply(null, this.players.map(function (p) { return p.bet; }));
    this.street = 'preflop';
    // first actor: heads-up button/SB, otherwise UTG (left of BB)
    var firstFrom = headsUp ? bbSeat : bbSeat;
    this.actionOn = this.nextSeat(firstFrom, function (p) { return this.needsAction(p); }.bind(this));
    if (this.actionOn < 0) this.advanceStreet(); // everyone all-in from blinds
    return this.events;
  };

  Game.prototype.postBlind = function (seat, amount, label) {
    var p = this.players[seat];
    var pay = Math.min(amount, p.stack);
    p.stack -= pay; p.bet += pay; p.committed += pay;
    if (p.stack === 0) p.allIn = true;
    p.lastAction = label;
    this.emit({ type: 'blind', seat: seat, playerId: p.id, amount: pay, label: label });
  };

  Game.prototype.needsAction = function (p) {
    return p.inHand && !p.folded && !p.allIn && p.stack > 0 &&
      (!p.acted || p.bet < this.currentBet);
  };

  Game.prototype.legalActions = function (seat) {
    var p = this.players[seat];
    var toCall = Math.min(p.stack, Math.max(0, this.currentBet - p.bet));
    var maxRaiseTo = p.bet + p.stack;
    var minRaiseTo = this.currentBet === 0 ? this.bigBlind : this.currentBet + this.lastRaiseSize;
    var canRaise = p.mayRaise && maxRaiseTo > this.currentBet;
    return {
      fold: true,
      check: this.currentBet <= p.bet,
      call: toCall > 0 ? toCall : 0,
      canRaise: canRaise,
      minRaiseTo: canRaise ? Math.min(minRaiseTo, maxRaiseTo) : 0,
      maxRaiseTo: canRaise ? maxRaiseTo : 0,
      allInTo: maxRaiseTo,
      toCall: Math.max(0, this.currentBet - p.bet)
    };
  };

  // action: {type:'fold'|'check'|'call'|'raise'|'allin', raiseTo:number}
  Game.prototype.act = function (seat, action) {
    if (this.street === 'complete' || this.street === 'idle') throw new Error('ハンドが進行していません');
    if (seat !== this.actionOn) throw new Error('手番ではありません');
    var p = this.players[seat];
    var legal = this.legalActions(seat);
    var ev = { type: action.type, seat: seat, playerId: p.id, amount: 0 };

    if (action.type === 'fold') {
      p.folded = true; p.lastAction = 'フォールド';
    } else if (action.type === 'check') {
      if (!legal.check) throw new Error('チェックできません');
      p.lastAction = 'チェック';
    } else if (action.type === 'call') {
      if (!legal.call) throw new Error('コールする額がありません');
      ev.amount = legal.call;
      this.pay(p, legal.call);
      p.lastAction = p.allIn ? 'オールイン' : 'コール';
      ev.type = p.allIn ? 'allin' : 'call';
    } else if (action.type === 'raise' || action.type === 'allin') {
      var raiseTo = action.type === 'allin' ? legal.allInTo : Math.floor(action.raiseTo);
      if (raiseTo <= this.currentBet) {
        // all-in that does not exceed current bet is a call
        if (action.type !== 'allin') throw new Error('レイズ額が不足しています');
        ev.amount = legal.call; this.pay(p, legal.call);
        p.lastAction = 'オールイン'; ev.type = 'allin';
      } else {
        if (!legal.canRaise) throw new Error('レイズ権がありません');
        if (raiseTo > legal.maxRaiseTo) throw new Error('スタックを超えています');
        var isAllIn = raiseTo === legal.maxRaiseTo;
        if (!isAllIn && raiseTo < legal.minRaiseTo) throw new Error('最小レイズ額未満です');
        var increment = raiseTo - this.currentBet;
        var fullRaise = increment >= this.lastRaiseSize;
        ev.amount = raiseTo - p.bet;
        ev.raiseTo = raiseTo;
        ev.fullRaise = fullRaise;
        this.pay(p, raiseTo - p.bet);
        this.currentBet = raiseTo;
        if (fullRaise) {
          this.lastRaiseSize = increment;
          // reopen betting for everyone else
          this.players.forEach(function (q) { if (q !== p && q.inHand && !q.folded) q.mayRaise = true; });
        }
        // a short all-in does NOT reopen raising for players who already acted
        p.lastAction = isAllIn ? 'オールイン' : (this.street && ev.amount && legal.toCall === 0 && increment === raiseTo ? 'ベット' : 'レイズ');
        if (legal.toCall === 0 && !isAllIn) { p.lastAction = 'ベット'; ev.type = 'bet'; }
        else ev.type = isAllIn ? 'allin' : 'raise';
      }
    } else {
      throw new Error('不明なアクション: ' + action.type);
    }

    p.acted = true;
    p.mayRaise = false;
    ev.bet = p.bet; ev.stack = p.stack; ev.pot = this.potTotal();
    this.emit(ev);
    this.log.push(p.name + ': ' + p.lastAction + (ev.amount ? ' ' + ev.amount : ''));
    this.afterAction();
    return ev;
  };

  Game.prototype.pay = function (p, amount) {
    amount = Math.min(amount, p.stack);
    p.stack -= amount; p.bet += amount; p.committed += amount;
    if (p.stack === 0) p.allIn = true;
    return amount;
  };

  Game.prototype.activePlayers = function () {
    return this.players.filter(function (p) { return p.inHand && !p.folded; });
  };

  Game.prototype.afterAction = function () {
    var active = this.activePlayers();
    if (active.length === 1) { this.finishByFold(active[0]); return; }
    var next = this.nextSeat(this.actionOn, function (p) { return this.needsAction(p); }.bind(this));
    // nextSeat wraps full circle; ensure we don't pick someone who doesn't need action
    if (next >= 0 && this.needsAction(this.players[next])) { this.actionOn = next; return; }
    this.endBettingRound();
  };

  // Return the uncalled portion of the largest bet, if any.
  Game.prototype.returnUncalled = function () {
    var active = this.activePlayers();
    if (!active.length) return;
    var sorted = active.slice().sort(function (a, b) { return b.bet - a.bet; });
    var top = sorted[0];
    var second = sorted.length > 1 ? sorted[1].bet : 0;
    if (top.bet > second) {
      var refund = top.bet - second;
      top.bet -= refund; top.committed -= refund; top.stack += refund;
      if (top.stack > 0) top.allIn = false;
      this.emit({ type: 'uncalledReturn', playerId: top.id, amount: refund });
    }
  };

  Game.prototype.endBettingRound = function () {
    this.returnUncalled();
    this.emit({ type: 'streetEnd', street: this.street, pot: this.potTotal() });
    var canAct = this.activePlayers().filter(function (p) { return !p.allIn && p.stack > 0; });
    if (this.street === 'river') { this.showdown(); return; }
    if (canAct.length <= 1) { this.runOutBoard(); return; }
    this.advanceStreet();
  };

  Game.prototype.dealBoard = function (count) {
    this.deck.pop(); // burn
    for (var i = 0; i < count; i++) this.board.push(this.deck.pop());
  };

  Game.prototype.advanceStreet = function () {
    var next = { preflop: 'flop', flop: 'turn', turn: 'river' }[this.street];
    if (!next) { this.showdown(); return; }
    this.street = next;
    this.dealBoard(next === 'flop' ? 3 : 1);
    this.players.forEach(function (p) { p.bet = 0; p.acted = false; p.mayRaise = true; if (!p.folded) p.lastAction = null; });
    this.currentBet = 0;
    this.lastRaiseSize = this.bigBlind;
    this.emit({ type: 'street', street: next, board: this.board.slice() });
    var canAct = this.activePlayers().filter(function (p) { return !p.allIn && p.stack > 0; });
    if (canAct.length <= 1) { this.runOutBoard(); return; }
    this.actionOn = this.nextSeat(this.button, function (p) { return this.needsAction(p); }.bind(this));
  };

  Game.prototype.runOutBoard = function () {
    // No further betting possible: deal remaining streets, then showdown.
    while (this.board.length < 5) {
      var next = this.board.length === 0 ? 'flop' : (this.board.length === 3 ? 'turn' : 'river');
      this.street = next;
      this.dealBoard(next === 'flop' ? 3 : 1);
      this.players.forEach(function (p) { p.bet = 0; });
      this.currentBet = 0;
      this.emit({ type: 'street', street: next, board: this.board.slice(), runout: true });
    }
    this.showdown();
  };

  Game.prototype.buildPots = function () {
    var levels = [];
    this.players.forEach(function (p) {
      if (p.committed > 0 && levels.indexOf(p.committed) < 0) levels.push(p.committed);
    });
    levels.sort(function (a, b) { return a - b; });
    var pots = [], prev = 0;
    levels.forEach(function (level) {
      var contributors = this.players.filter(function (p) { return p.committed >= level; });
      var amount = (level - prev) * contributors.length;
      var eligible = contributors.filter(function (p) { return !p.folded; });
      prev = level;
      if (amount <= 0) return;
      if (!eligible.length) {
        // money from a folded player above everyone else: goes into previous pot
        if (pots.length) { pots[pots.length - 1].amount += amount; return; }
        eligible = this.activePlayers();
      }
      var key = eligible.map(function (p) { return p.id; }).sort().join(',');
      var last = pots[pots.length - 1];
      if (last && last.key === key) last.amount += amount;
      else pots.push({ amount: amount, eligible: eligible.slice(), key: key });
    }, this);
    return pots;
  };

  Game.prototype.awardPots = function (pots, evaluations) {
    var payouts = {};
    var potResults = [];
    var self = this;
    pots.forEach(function (pot) {
      var best = null, winners = [];
      pot.eligible.forEach(function (p) {
        var ev = evaluations ? evaluations[p.id] : null;
        if (!best || (ev && compareEval(ev, best) > 0)) { best = ev; winners = [p]; }
        else if (ev && compareEval(ev, best) === 0) winners.push(p);
      });
      var share = Math.floor(pot.amount / winners.length);
      var odd = pot.amount - share * winners.length;
      // odd chips go one each to winners closest to the button's left
      var ordered = winners.slice().sort(function (a, b) {
        var da = (self.players.indexOf(a) - self.button + self.players.length) % self.players.length;
        var db = (self.players.indexOf(b) - self.button + self.players.length) % self.players.length;
        return da - db;
      });
      winners.forEach(function (p) { payouts[p.id] = (payouts[p.id] || 0) + share; });
      for (var i = 0; i < odd; i++) payouts[ordered[i].id] += 1;
      potResults.push({
        amount: pot.amount,
        winners: winners.map(function (p) { return p.id; }),
        handName: best ? best.name : null
      });
    });
    Object.keys(payouts).forEach(function (id) {
      self.byId(id).stack += payouts[id];
    });
    return { payouts: payouts, pots: potResults };
  };

  Game.prototype.finishByFold = function (winner) {
    this.returnUncalled();
    var pot = this.potTotal();
    winner.stack += pot;
    this.street = 'complete';
    this.actionOn = -1;
    this.result = {
      showdown: false,
      payouts: {}, pots: [{ amount: pot, winners: [winner.id], handName: null }],
      board: this.board.slice()
    };
    this.result.payouts[winner.id] = pot;
    this.emit({ type: 'handEnd', result: this.result });
  };

  Game.prototype.showdown = function () {
    this.returnUncalled();
    var active = this.activePlayers();
    var evaluations = {};
    active.forEach(function (p) {
      evaluations[p.id] = evaluate(p.hole.concat(this.board));
    }, this);
    var pots = this.buildPots();
    var awarded = this.awardPots(pots, evaluations);
    this.street = 'complete';
    this.actionOn = -1;
    this.result = {
      showdown: true,
      payouts: awarded.payouts,
      pots: awarded.pots,
      board: this.board.slice(),
      hands: {}
    };
    active.forEach(function (p) {
      this.result.hands[p.id] = {
        hole: p.hole.slice(),
        category: evaluations[p.id].category,
        name: evaluations[p.id].name,
        cards: evaluations[p.id].cards
      };
    }, this);
    this.emit({ type: 'handEnd', result: this.result });
  };

  return {
    SUITS: SUITS, CATEGORY_NAMES: CATEGORY_NAMES, cardLabel: cardLabel,
    makeDeck: makeDeck, shuffle: shuffle,
    evaluate: evaluate, evaluate5: evaluate5, evaluatePartial: evaluatePartial,
    compareEval: compareEval, Game: Game
  };
});
