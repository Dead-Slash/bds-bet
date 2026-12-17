// Dice : tirage entre 0,00 et 99,99, pari « moins de » ou « plus de » la cible. RTP 97 %.
const rng = require('../rng');
const { badRequest } = require('../../../utils/errors');
const { round2 } = require('../../../utils/money');

const RTP = 0.97;

function parse(p) {
  const target = Number(p.target);
  if (!Number.isInteger(target) || target < 2 || target > 98 || !['under', 'over'].includes(p.dir)) throw badRequest('INVALID_BET');
  const chance = p.dir === 'under' ? target / 100 : (100 - target) / 100;
  return { stake: rng.amount(p.amount), target, dir: p.dir, multiplier: Math.floor((RTP / chance) * 10000) / 10000 };
}

module.exports = {
  config: () => ({ rtp: RTP, chips: [0.5, 1, 2, 5, 10, 25, 100] }),
  stake: (p) => parse(p).stake,
  play(p) {
    const { stake, target, dir, multiplier } = parse(p);
    const roll = rng.int(0, 9999) / 100;
    const won = dir === 'under' ? roll < target : roll >= target;
    return { win: won ? round2(stake * multiplier) : 0, result: { roll, won, multiplier } };
  },
};
