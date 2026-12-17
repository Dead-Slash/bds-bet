// Baccarat punto banco (sabot infini). Joueur 1:1, Banque 0,95:1, Égalité 8:1 ;
// en cas d'égalité, les mises Joueur et Banque sont rendues.
const rng = require('../rng');
const { badRequest } = require('../../../utils/errors');
const { round2 } = require('../../../utils/money');

const SUITS = ['s', 'h', 'd', 'c'];
const draw = () => ({ r: rng.int(1, 13), s: SUITS[rng.int(0, 3)] });
const value = (c) => (c.r >= 10 ? 0 : c.r);
const total = (hand) => hand.reduce((s, c) => s + value(c), 0) % 10;

function parse(p) {
  const bets = {};
  for (const k of ['player', 'banker', 'tie']) {
    if (p[k] !== undefined && p[k] !== null && Number(p[k]) !== 0) bets[k] = rng.amount(p[k]);
  }
  if (!Object.keys(bets).length) throw badRequest('INVALID_BET');
  return bets;
}

// Règle de tirage de la Banque selon la 3e carte du Joueur
function bankerDraws(b, third) {
  if (third === null) return b <= 5;
  const t = value(third);
  if (b <= 2) return true;
  if (b === 3) return t !== 8;
  if (b === 4) return t >= 2 && t <= 7;
  if (b === 5) return t >= 4 && t <= 7;
  if (b === 6) return t === 6 || t === 7;
  return false;
}

module.exports = {
  config: () => ({ chips: [0.5, 1, 2, 5, 10, 25, 100], pays: { player: 2, banker: 1.95, tie: 9 } }),
  stake: (p) => round2(Object.values(parse(p)).reduce((a, b) => a + b, 0)),
  play(p) {
    const bets = parse(p);
    const player = [draw(), draw()];
    const banker = [draw(), draw()];
    const natural = total(player) >= 8 || total(banker) >= 8;
    if (!natural) {
      let third = null;
      if (total(player) <= 5) {
        third = draw();
        player.push(third);
      }
      if (bankerDraws(total(banker), third)) banker.push(draw());
    }
    const pt = total(player);
    const bt = total(banker);
    const outcome = pt > bt ? 'player' : bt > pt ? 'banker' : 'tie';
    let win = 0;
    if (outcome === 'player') win += (bets.player || 0) * 2;
    if (outcome === 'banker') win += (bets.banker || 0) * 1.95;
    if (outcome === 'tie') win += (bets.tie || 0) * 9 + (bets.player || 0) + (bets.banker || 0);
    return { win: round2(win), result: { player, banker, playerTotal: pt, bankerTotal: bt, outcome } };
  },
};
