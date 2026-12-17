// Machine à sous 3×3, 5 lignes (3 horizontales + 2 diagonales). Gain : 3 symboles identiques sur une ligne.
// RTP = somme(p³ × gain) = 96,06 %.
const rng = require('../rng');
const { round2 } = require('../../../utils/money');

const WEIGHTS = [30, 25, 20, 12, 7, 4, 2]; // du symbole le plus courant au plus rare
const PAYS = [8, 15, 30, 75, 200, 750, 3000]; // multiplicateur de la mise par ligne
const LINES = [
  [[0, 0], [1, 0], [2, 0]],
  [[0, 1], [1, 1], [2, 1]],
  [[0, 2], [1, 2], [2, 2]],
  [[0, 0], [1, 1], [2, 2]],
  [[0, 2], [1, 1], [2, 0]],
];

module.exports = {
  config: () => ({ lines: LINES.length, pays: PAYS, chips: [0.5, 1, 2, 5, 10, 20, 50, 100] }),
  stake: (p) => rng.amount(p.amount),
  play(p) {
    const stake = rng.amount(p.amount);
    const grid = [0, 1, 2].map(() => [0, 1, 2].map(() => rng.weighted(WEIGHTS))); // grid[rouleau][rangée]
    const lineBet = stake / LINES.length;
    const wins = [];
    let win = 0;
    LINES.forEach((line, i) => {
      const [a, b, c] = line.map(([r, row]) => grid[r][row]);
      if (a === b && b === c) {
        const amount = round2(lineBet * PAYS[a]);
        wins.push({ line: i, symbol: a, amount });
        win += amount;
      }
    });
    return { win: round2(win), result: { grid, wins } };
  },
};
