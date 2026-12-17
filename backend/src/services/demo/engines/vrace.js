// Courses virtuelles (chevaux ou lévriers) : 6 partants, programme renouvelé chaque minute,
// pari « gagnant ». Cotes = 92 % / probabilité de victoire.
const rng = require('../rng');
const { badRequest } = require('../../../utils/errors');
const { round2 } = require('../../../utils/money');

const ROUND_MS = 60 * 1000;
const PAYOUT = 0.92;
const NAMES = {
  horses: ['Desert Wind', 'Golden Arrow', 'Night Fury', 'Silver Storm', 'Royal Flame', 'Blue Thunder', 'Lucky Star',
    'Sahara Queen', 'Iron Heart', 'Midnight Run', 'Wild Spirit', 'Atlas King'],
  greyhounds: ['Rapid Rex', 'Swift Shadow', 'Bolt Runner', 'Flash Gordon', 'Speedy Sue', 'Jet Blaze', 'Turbo Tom',
    'Dash Diva', 'Rocket Rio', 'Lightning Lou', 'Zippy Zed', 'Quick Queen'],
};

const kindOf = (game) => (game.external_id.includes('greyhound') ? 'greyhounds' : 'horses');

function program(kind, key) {
  const rand = rng.seeded(rng.hashSeed(`vrace:${kind}:${key}`));
  const names = [...NAMES[kind]];
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  const strengths = names.slice(0, 6).map(() => 1 + rand() * 9);
  const weights = strengths.map((s) => s ** 1.5);
  const sum = weights.reduce((a, b) => a + b, 0);
  const runners = names.slice(0, 6).map((name, i) => {
    const p = weights[i] / sum;
    return { id: i + 1, name, p, odds: Math.max(1.05, Math.floor((PAYOUT / p) * 100) / 100) };
  });
  return { key, kind, startsAt: key * ROUND_MS, endsAt: (key + 1) * ROUND_MS, runners };
}

const publicProgram = (kind, key) => {
  const pr = program(kind, key);
  return { ...pr, runners: pr.runners.map(({ id, name, odds }) => ({ id, name, odds })) };
};
const currentKey = () => Math.floor(Date.now() / ROUND_MS);

function parse(p, game) {
  const key = Number(p.key);
  const cur = currentKey();
  if (key !== cur && key !== cur - 1) throw badRequest('ROUND_EXPIRED');
  const pr = program(kindOf(game), key);
  const runner = pr.runners.find((r) => r.id === Number(p.runner));
  if (!runner) throw badRequest('INVALID_BET');
  return { stake: rng.amount(p.amount), runner, runners: pr.runners };
}

module.exports = {
  config: (game) => ({ program: publicProgram(kindOf(game), currentKey()), kind: kindOf(game), roundMs: ROUND_MS, chips: [0.5, 1, 2, 5, 10, 25, 100] }),
  program: (game) => publicProgram(kindOf(game), currentKey()),
  stake: (p, game) => parse(p, game).stake,
  play(p, game) {
    const { stake, runner, runners } = parse(p, game);
    // Ordre d'arrivée : tirages successifs pondérés par les probabilités (le 1er est le gagnant)
    const left = [...runners];
    const order = [];
    while (left.length) {
      const i = rng.weighted(left.map((r) => r.p));
      order.push(left.splice(i, 1)[0].id);
    }
    const won = order[0] === runner.id;
    return { win: won ? round2(stake * runner.odds) : 0, result: { order, pick: runner.id, odds: runner.odds, won } };
  },
};
