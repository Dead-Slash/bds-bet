// Roulette européenne (un seul zéro). RTP 97,3 % sur toutes les mises.
const rng = require('../rng');
const { badRequest } = require('../../../utils/errors');
const { round2 } = require('../../../utils/money');

const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

// Type de mise → [valeurs acceptées, test gagnant, multiplicateur (mise comprise)]
const TYPES = {
  n: [(v) => Number.isInteger(v) && v >= 0 && v <= 36, (n, v) => n === v, 36],
  red: [null, (n) => REDS.has(n), 2],
  black: [null, (n) => n > 0 && !REDS.has(n), 2],
  even: [null, (n) => n > 0 && n % 2 === 0, 2],
  odd: [null, (n) => n % 2 === 1, 2],
  low: [null, (n) => n >= 1 && n <= 18, 2],
  high: [null, (n) => n >= 19, 2],
  dozen: [(v) => [1, 2, 3].includes(v), (n, v) => n > 0 && Math.ceil(n / 12) === v, 3],
  column: [(v) => [1, 2, 3].includes(v), (n, v) => n > 0 && ((n - 1) % 3) + 1 === v, 3],
};

function parseBets(p) {
  if (!Array.isArray(p.bets) || !p.bets.length || p.bets.length > 60) throw badRequest('INVALID_BET');
  return p.bets.map((b) => {
    const type = TYPES[b && b.t];
    if (!type) throw badRequest('INVALID_BET');
    const v = type[0] ? Number(b.v) : null;
    if (type[0] && !type[0](v)) throw badRequest('INVALID_BET');
    return { t: b.t, v, a: rng.amount(b.a) };
  });
}

module.exports = {
  config: () => ({ reds: [...REDS], chips: [0.5, 1, 2, 5, 10, 25, 100] }),
  stake: (p) => round2(parseBets(p).reduce((s, b) => s + b.a, 0)),
  play(p) {
    const bets = parseBets(p);
    const number = rng.int(0, 36);
    let win = 0;
    const winning = [];
    bets.forEach((b, i) => {
      const [, test, mult] = TYPES[b.t];
      if (test(number, b.v)) {
        win += b.a * mult;
        winning.push(i);
      }
    });
    return { win: round2(win), result: { number, color: number === 0 ? 'green' : REDS.has(number) ? 'red' : 'black', winning } };
  },
};
