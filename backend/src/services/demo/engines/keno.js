// Keno : 40 numéros, 10 tirés, le joueur en choisit 1 à 8.
// Table de gains calculée (loi hypergéométrique) pour un RTP de 95 % quel que soit le nombre de choix.
const rng = require('../rng');
const { badRequest } = require('../../../utils/errors');
const { round2 } = require('../../../utils/money');

const POOL = 40;
const DRAWN = 10;
const MAX_PICKS = 8;
const RTP = 0.95;

const comb = (n, k) => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};
const prob = (picks, hits) => (comb(picks, hits) * comb(POOL - picks, DRAWN - hits)) / comb(POOL, DRAWN);

const MAX_MULT = 5000;

// PAYTABLE[picks][hits] = multiplicateur ; le RTP est réparti entre les résultats gagnants (poids hits²).
// Un gain plafonné à ×5000 rend sa part de RTP aux autres résultats gagnants.
const PAYTABLE = {};
for (let n = 1; n <= MAX_PICKS; n++) {
  const mult = {};
  let free = [];
  for (let h = Math.max(1, Math.ceil(n / 2)); h <= n; h++) free.push(h);
  let budget = RTP;
  for (;;) {
    const weightSum = free.reduce((s, h) => s + h * h, 0);
    const capped = free.filter((h) => (budget * h * h) / weightSum / prob(n, h) > MAX_MULT);
    if (!capped.length) {
      for (const h of free) mult[h] = (budget * h * h) / weightSum / prob(n, h);
      break;
    }
    for (const h of capped) {
      mult[h] = MAX_MULT;
      budget -= MAX_MULT * prob(n, h);
    }
    free = free.filter((h) => !capped.includes(h));
  }
  PAYTABLE[n] = {};
  for (const h of Object.keys(mult)) PAYTABLE[n][h] = Math.floor(mult[h] * 100) / 100;
}

function parse(p) {
  const picks = Array.isArray(p.picks) ? [...new Set(p.picks.map(Number))] : [];
  if (!picks.length || picks.length > MAX_PICKS || picks.some((x) => !Number.isInteger(x) || x < 1 || x > POOL)) {
    throw badRequest('INVALID_BET');
  }
  return { picks, stake: rng.amount(p.amount) };
}

module.exports = {
  config: () => ({ pool: POOL, drawn: DRAWN, maxPicks: MAX_PICKS, paytable: PAYTABLE, chips: [0.5, 1, 2, 5, 10, 25] }),
  stake: (p) => parse(p).stake,
  play(p) {
    const { picks, stake } = parse(p);
    const drawn = rng.shuffle(Array.from({ length: POOL }, (_, i) => i + 1)).slice(0, DRAWN);
    const hits = picks.filter((x) => drawn.includes(x));
    const mult = PAYTABLE[picks.length][hits.length] || 0;
    return { win: round2(stake * mult), result: { drawn, hits, multiplier: mult } };
  },
  PAYTABLE,
};
