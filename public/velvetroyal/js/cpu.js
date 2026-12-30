/*
 * VELVET ROYAL - CPU players. Pure JS, depends only on engine.js.
 * Personalities differ in looseness, aggression, bluffing and sizing.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.VelvetCPU = factory(root.VelvetEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  var PERSONALITIES = {
    cautious:  { label: '慎重型',   loose: 0.82, aggression: 0.35, bluff: 0.02, callMargin: 0.10, raiseFreq: 0.45, sizeFactor: 0.8 },
    aggressive:{ label: '攻撃型',   loose: 1.12, aggression: 0.85, bluff: 0.10, callMargin: -0.02, raiseFreq: 0.8, sizeFactor: 1.25 },
    bluffer:   { label: 'ブラフ型', loose: 1.05, aggression: 0.75, bluff: 0.22, callMargin: 0.02, raiseFreq: 0.75, sizeFactor: 1.1 },
    balanced:  { label: 'バランス型', loose: 1.0, aggression: 0.55, bluff: 0.06, callMargin: 0.04, raiseFreq: 0.6, sizeFactor: 1.0 },
    beginner:  { label: '初心者型', loose: 1.35, aggression: 0.3, bluff: 0.03, callMargin: -0.10, raiseFreq: 0.3, sizeFactor: 0.6 }
  };

  var ROSTER = [
    { name: 'レオ',     personality: 'aggressive', avatar: 1, profile: '元ディーラー。圧の強いベットが得意。' },
    { name: 'ミサキ',   personality: 'cautious',   avatar: 2, profile: '慎重派。強い手でしか大きく出ない。' },
    { name: 'ジャック', personality: 'bluffer',    avatar: 3, profile: '表情が読めないブラフの達人。' },
    { name: 'ユキ',     personality: 'balanced',   avatar: 4, profile: '冷静な計算派。隙が少ない。' },
    { name: 'タロウ',   personality: 'beginner',   avatar: 5, profile: 'ポーカー歴3ヶ月。よくコールする。' },
    { name: 'ヴィクトリア', personality: 'balanced', avatar: 6, profile: '高級カジノの常連。優雅に勝つ。' },
    { name: 'ケンジ',   personality: 'cautious',   avatar: 7, profile: '堅実な守りのプロ。' },
    { name: 'ルナ',     personality: 'aggressive', avatar: 0, profile: '直感で攻める若手プレイヤー。' }
  ];

  // Chen formula based preflop strength, roughly 0..1
  function preflopStrength(hole) {
    var hi = Math.max(hole[0].r, hole[1].r), lo = Math.min(hole[0].r, hole[1].r);
    var suited = hole[0].s === hole[1].s;
    var score;
    if (hi === lo) score = Math.max(5, hi * 0.9);           // pairs
    else {
      score = hi === 14 ? 10 : hi === 13 ? 8 : hi === 12 ? 7 : hi === 11 ? 6 : hi / 2;
      if (suited) score += 2;
      var gap = hi - lo - 1;
      score -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
      if (gap <= 1 && hi < 12) score += 1;                  // straight potential
    }
    return Math.max(0, Math.min(1, (score - 1.5) / 15));
  }

  // Monte Carlo equity vs `opponents` random hands.
  function equity(hole, board, opponents, iterations, rng) {
    rng = rng || Math.random;
    var used = {};
    hole.concat(board).forEach(function (c) { used[c.r * 4 + c.s] = true; });
    var rest = E.makeDeck().filter(function (c) { return !used[c.r * 4 + c.s]; });
    var wins = 0;
    for (var it = 0; it < iterations; it++) {
      var deck = E.shuffle(rest.slice(), rng);
      var fullBoard = board.slice();
      var pos = 0;
      while (fullBoard.length < 5) fullBoard.push(deck[pos++]);
      var mine = E.evaluate(hole.concat(fullBoard));
      var result = 1;
      for (var o = 0; o < opponents; o++) {
        var opp = E.evaluate([deck[pos++], deck[pos++]].concat(fullBoard));
        var cmp = E.compareEval(mine, opp);
        if (cmp < 0) { result = 0; break; }
        if (cmp === 0) result = Math.min(result, 0.5);
      }
      wins += result;
    }
    return wins / iterations;
  }

  function drawBonus(hole, board) {
    if (board.length < 3 || board.length > 4) return 0;
    var cards = hole.concat(board);
    var suitCount = [0, 0, 0, 0];
    cards.forEach(function (c) { suitCount[c.s]++; });
    var bonus = 0;
    if (Math.max.apply(null, suitCount) === 4) bonus += 0.16; // flush draw
    var ranks = {};
    cards.forEach(function (c) { ranks[c.r] = true; if (c.r === 14) ranks[1] = true; });
    for (var lo = 1; lo <= 10; lo++) {
      var n = 0;
      for (var r = lo; r < lo + 5; r++) if (ranks[r]) n++;
      if (n === 4) { bonus += 0.13; break; }                  // straight draw
    }
    return bonus;
  }

  /*
   * Decide an action for `seat` in game `g`.
   * opts: { rng, mcIterations } - returns engine action object.
   */
  function decide(g, seat, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var p = g.players[seat];
    var pers = PERSONALITIES[p.personality] || PERSONALITIES.balanced;
    var legal = g.legalActions(seat);
    var opponents = g.activePlayers().filter(function (q) { return q !== p; }).length;
    var pot = g.potTotal();
    var toCall = legal.toCall;

    // hand strength 0..1 (equity-flavoured)
    var strength;
    if (g.board.length === 0) {
      strength = preflopStrength(p.hole);
      // position: later is better
      var posBonus = 0;
      var n = g.players.filter(function (q) { return q.inHand; }).length;
      var distFromButton = (seat - g.button + g.players.length) % g.players.length;
      if (n > 2 && distFromButton >= n - 2) posBonus = 0.05;
      strength += posBonus;
    } else {
      var mc = opts.mcIterations || 90;
      strength = equity(p.hole, g.board, Math.max(1, opponents), mc, rng);
      strength = Math.min(1, strength + drawBonus(p.hole, g.board) * 0.4);
    }
    // beginner misjudges strength
    if (p.personality === 'beginner') strength += (rng() - 0.5) * 0.22;
    strength = Math.max(0, Math.min(1, strength));

    var stackBB = (p.stack + p.bet) / g.bigBlind;
    var effectiveStrength = strength * pers.loose;
    var bluffing = rng() < pers.bluff && strength < 0.45;

    function raiseAction(fractionOfPot) {
      if (!legal.canRaise) return null;
      var target;
      if (g.currentBet === 0) target = Math.round(pot * fractionOfPot);
      else target = g.currentBet + Math.round((pot + toCall) * fractionOfPot);
      target = Math.max(target, legal.minRaiseTo);
      // round to nice chip increments
      var step = g.bigBlind >= 100 ? 50 : 10;
      target = Math.round(target / step) * step;
      target = Math.max(legal.minRaiseTo, Math.min(target, legal.maxRaiseTo));
      if (target >= legal.maxRaiseTo) return { type: 'allin' };
      return { type: 'raise', raiseTo: target };
    }

    // Short stack: push/fold territory
    if (stackBB <= 12 && (effectiveStrength > 0.62 || (toCall > 0 && effectiveStrength > 0.55))) {
      if (legal.canRaise) return { type: 'allin' };
      if (legal.call) return { type: 'call' };
    }

    // Preflop: opening raises and 3-bets need their own thresholds,
    // because raw Chen strength is not equity against a raising range.
    if (g.board.length === 0 && toCall > 0) {
      if (toCall <= g.bigBlind) { // unraised pot
        if ((effectiveStrength > 0.42 - pers.aggression * 0.14 || bluffing) && legal.canRaise) {
          var open = raiseAction(0.75 + rng() * 0.45);
          if (open) return open;
        }
        if (effectiveStrength > 0.24 - (pers.loose - 1) * 0.1) return { type: 'call' };
        return { type: 'fold' };
      }
      // facing a raise
      if ((effectiveStrength > 0.62 - pers.aggression * 0.1 || bluffing) && legal.canRaise && rng() < pers.raiseFreq + 0.3) {
        var threeBet = raiseAction(0.85 + rng() * 0.6);
        if (threeBet) return threeBet;
      }
      var preOdds = toCall / (pot + toCall);
      if (effectiveStrength > preOdds + 0.16 + pers.callMargin) return { type: 'call' };
      if (toCall <= g.bigBlind * 3 && effectiveStrength > 0.34 - (pers.loose - 1) * 0.35 && rng() < pers.loose - 0.45) return { type: 'call' };
      return { type: 'fold' };
    }

    if (toCall === 0) {
      // can check or bet
      var betThreshold = 0.52 - pers.aggression * 0.14;
      if (bluffing || effectiveStrength > betThreshold) {
        if (rng() < pers.raiseFreq + 0.25) {
          var bet = raiseAction((0.5 + rng() * 0.5) * pers.sizeFactor);
          if (bet) return bet;
        }
      }
      return { type: 'check' };
    }

    // facing a bet
    var potOdds = toCall / (pot + toCall);
    var callThreshold = potOdds + pers.callMargin - (pers.loose - 1) * 0.08;
    var raiseThreshold = 0.78 - pers.aggression * 0.16;

    if ((effectiveStrength > raiseThreshold || bluffing) && legal.canRaise) {
      if (rng() < pers.raiseFreq + 0.2) {
        var raise = raiseAction((0.7 + rng() * 0.8) * pers.sizeFactor);
        if (raise) return raise;
      }
    }
    if (effectiveStrength > callThreshold) {
      // occasionally slow-play / trap with very strong hands
      return { type: 'call' };
    }
    // cheap calls from loose players
    if (toCall <= g.bigBlind * 2 && effectiveStrength > 0.3 && rng() < (pers.loose - 0.6)) {
      return { type: 'call' };
    }
    return { type: 'fold' };
  }

  // Human-like thinking time (ms), varies by personality and decision size.
  function thinkTime(personality, rng) {
    rng = rng || Math.random;
    var base = personality === 'beginner' ? 1400 : personality === 'cautious' ? 1200 : 800;
    return Math.round(base * (0.55 + rng() * 1.1));
  }

  var CHAT_LINES = {
    greeting: ['よろしくお願いします！', 'いい勝負にしましょう', '今日はついてる気がする'],
    win: ['やった！', 'いいハンドでした', 'ありがとうございます'],
    lose: ['くっ…次こそ', '読みが外れた', 'ナイスハンド！'],
    bluffCaught: ['バレたか…', 'よくコールしましたね'],
    nice: ['ナイス！', 'すごい！', 'いいプレイ'],
    thanks: ['ありがとう', 'どうも！']
  };

  return {
    PERSONALITIES: PERSONALITIES, ROSTER: ROSTER,
    preflopStrength: preflopStrength, equity: equity,
    decide: decide, thinkTime: thinkTime, CHAT_LINES: CHAT_LINES
  };
});
