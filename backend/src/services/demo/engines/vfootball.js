// Football virtuel : un programme de 4 matchs par minute (identique pour tous les joueurs),
// mise 1X2 puis match simulé (buts selon une loi de Poisson). Cotes = 93 % / probabilité réelle.
const rng = require('../rng');
const { badRequest } = require('../../../utils/errors');
const { round2 } = require('../../../utils/money');

const ROUND_MS = 60 * 1000;
const PAYOUT = 0.93;
const TEAMS = [
  ['Lions FC', 88], ['Royal Eagles', 85], ['Atlas United', 82], ['Desert Stars', 78], ['Blue Harbour', 76],
  ['Red Falcons', 74], ['Olive City', 71], ['Medina Athletic', 69], ['Coastline FC', 66], ['Northern Wolves', 64],
  ['Palm Rovers', 61], ['Sahara Sporting', 58], ['Golden Gazelles', 56], ['Kasbah Town', 53], ['Oasis Rangers', 50],
  ['Carthage Club', 48],
];

const pois = (l, k) => (Math.exp(-l) * l ** k) / [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800][k];

function probabilities(lh, la) {
  let p1 = 0;
  let px = 0;
  let p2 = 0;
  for (let h = 0; h <= 10; h++) {
    for (let a = 0; a <= 10; a++) {
      const p = pois(lh, h) * pois(la, a);
      if (h > a) p1 += p;
      else if (h === a) px += p;
      else p2 += p;
    }
  }
  const sum = p1 + px + p2;
  return { 1: p1 / sum, X: px / sum, 2: p2 / sum };
}

const odd = (p) => Math.max(1.01, Math.floor((PAYOUT / p) * 100) / 100);

// Programme de la minute `key` (déterministe)
function program(key) {
  const rand = rng.seeded(rng.hashSeed(`vfootball:${key}`));
  const teams = [...TEAMS];
  for (let i = teams.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [teams[i], teams[j]] = [teams[j], teams[i]];
  }
  const matches = [];
  for (let i = 0; i < 4; i++) {
    const [home, sh] = teams[i * 2];
    const [away, sa] = teams[i * 2 + 1];
    const lh = 1.45 * (sh / sa) ** 1.2;
    const la = 1.15 * (sa / sh) ** 1.2;
    const p = probabilities(lh, la);
    matches.push({ id: i, home, away, lh, la, p, odds: { 1: odd(p[1]), X: odd(p.X), 2: odd(p[2]) } });
  }
  return { key, startsAt: key * ROUND_MS, endsAt: (key + 1) * ROUND_MS, matches };
}

const publicProgram = (key) => {
  const pr = program(key);
  return { ...pr, matches: pr.matches.map(({ id, home, away, odds }) => ({ id, home, away, odds })) };
};
const currentKey = () => Math.floor(Date.now() / ROUND_MS);

function parse(p) {
  const key = Number(p.key);
  const cur = currentKey();
  // Programme en cours ou celui qui vient de se terminer (délai réseau)
  if (key !== cur && key !== cur - 1) throw badRequest('ROUND_EXPIRED');
  const match = program(key).matches[Number(p.match)];
  if (!match || !['1', 'X', '2'].includes(p.pick)) throw badRequest('INVALID_BET');
  return { stake: rng.amount(p.amount), match, pick: p.pick };
}

function goalMinutes(n) {
  return Array.from({ length: n }, () => rng.int(1, 90)).sort((a, b) => a - b);
}

module.exports = {
  config: () => ({ program: publicProgram(currentKey()), roundMs: ROUND_MS, chips: [0.5, 1, 2, 5, 10, 25, 100] }),
  program: () => publicProgram(currentKey()),
  stake: (p) => parse(p).stake,
  play(p) {
    const { stake, match, pick } = parse(p);
    // Tirage du résultat selon les mêmes probabilités que les cotes, puis du score correspondant
    const outcome = ['1', 'X', '2'][rng.weighted([match.p[1], match.p.X, match.p[2]])];
    let h;
    let a;
    do {
      h = rng.poisson(match.lh);
      a = rng.poisson(match.la);
    } while ((h > a ? '1' : h === a ? 'X' : '2') !== outcome);
    const events = [
      ...goalMinutes(h).map((m) => ({ minute: m, team: 'home' })),
      ...goalMinutes(a).map((m) => ({ minute: m, team: 'away' })),
    ].sort((x, y) => x.minute - y.minute);
    const odds = match.odds[pick];
    return {
      win: outcome === pick ? round2(stake * odds) : 0,
      result: { home: match.home, away: match.away, score: [h, a], events, outcome, pick, odds },
    };
  },
};
