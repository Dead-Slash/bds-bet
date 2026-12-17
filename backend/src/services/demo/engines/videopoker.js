// Vidéo poker en deux temps : « deal » (mise débitée, 5 cartes) puis « draw » (cartes gardées, gain).
// Jacks or Better 8/5 (RTP ≈ 97,3 % en jeu optimal) ; Tens or Better avec une table réduite (≈ 97,9 %).
const rng = require('../rng');
const { badRequest } = require('../../../utils/errors');
const { round2 } = require('../../../utils/money');

const TABLES = {
  'jacks-or-better': {
    minPair: 11,
    pays: { royal: 800, straightFlush: 50, four: 25, fullHouse: 8, flush: 5, straight: 4, three: 3, twoPair: 2, pair: 1 },
  },
  'tens-or-better': {
    minPair: 10,
    pays: { royal: 800, straightFlush: 50, four: 20, fullHouse: 6, flush: 5, straight: 4, three: 3, twoPair: 2, pair: 1 },
  },
};
const SUITS = ['s', 'h', 'd', 'c'];
const DECK = SUITS.flatMap((s) => [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((r) => ({ r, s })));

function evaluate(hand, minPair) {
  const ranks = hand.map((c) => c.r).sort((a, b) => a - b);
  const counts = Object.values(ranks.reduce((m, r) => ({ ...m, [r]: (m[r] || 0) + 1 }), {})).sort((a, b) => b - a);
  const flush = hand.every((c) => c.s === hand[0].s);
  const unique = new Set(ranks).size === 5;
  const wheel = ranks.join() === '2,3,4,5,14';
  const straight = unique && (ranks[4] - ranks[0] === 4 || wheel);
  if (straight && flush) return ranks[0] === 10 ? 'royal' : 'straightFlush';
  if (counts[0] === 4) return 'four';
  if (counts[0] === 3 && counts[1] === 2) return 'fullHouse';
  if (flush) return 'flush';
  if (straight) return 'straight';
  if (counts[0] === 3) return 'three';
  if (counts[0] === 2 && counts[1] === 2) return 'twoPair';
  if (counts[0] === 2) {
    const pairRank = ranks.find((r, i) => ranks.indexOf(r) !== i);
    if (pairRank >= minPair) return 'pair';
  }
  return null;
}

const table = (game) => TABLES[game.external_id] || TABLES['jacks-or-better'];

module.exports = {
  twoStep: true,
  config: (game) => ({ pays: table(game).pays, minPair: table(game).minPair, chips: [0.5, 1, 2, 5, 10, 25] }),
  stake: (p) => rng.amount(p.amount),
  deal(p) {
    const stake = rng.amount(p.amount);
    const deck = rng.shuffle(DECK);
    const hand = deck.slice(0, 5);
    return { stake, state: { stake, hand, rest: deck.slice(5) }, result: { hand } };
  },
  draw(state, p, game) {
    const holds = Array.isArray(p.holds) ? p.holds.slice(0, 5).map(Boolean) : [];
    if (holds.length !== 5) throw badRequest('INVALID_BET');
    const rest = [...state.rest];
    const hand = state.hand.map((c, i) => (holds[i] ? c : rest.shift()));
    const t = table(game);
    const rank = evaluate(hand, t.minPair);
    const win = rank ? round2(state.stake * t.pays[rank]) : 0;
    return { win, result: { hand, rank } };
  },
  evaluate,
};
