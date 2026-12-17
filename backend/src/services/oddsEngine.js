/**
 * Moteur de cotes interne basé sur une loi de Poisson.
 * - Pré-match : lambdas (buts attendus) calibrés sur les cotes 1X2 du fournisseur si disponibles,
 *   sinon estimés à partir des forces attaque/défense des équipes.
 * - Live : buts restants ~ Poisson(lambda * temps restant) ajoutés au score actuel.
 */

const MAX_GOALS = 10;
const OU_LINES = [0.5, 1.5, 2.5, 3.5, 4.5];
const BASE_HOME = 1.45;
const BASE_AWAY = 1.15;

function poissonPmf(lambda) {
  const p = [Math.exp(-lambda)];
  for (let k = 1; k <= MAX_GOALS; k++) p.push((p[k - 1] * lambda) / k);
  return p;
}

// Matrice P(buts supplémentaires domicile = i, extérieur = j)
function matrix(lh, la) {
  const ph = poissonPmf(lh);
  const pa = poissonPmf(la);
  return ph.map((x) => pa.map((y) => x * y));
}

// Probabilités de chaque sélection à partir du score courant et des buts restants attendus
function probabilities(lh, la, curHome = 0, curAway = 0) {
  const m = matrix(lh, la);
  const p = { home: 0, draw: 0, away: 0, btts: 0, totals: {} };
  for (const line of OU_LINES) p.totals[line] = 0;
  for (let i = 0; i <= MAX_GOALS; i++) {
    for (let j = 0; j <= MAX_GOALS; j++) {
      const pr = m[i][j];
      const h = curHome + i;
      const a = curAway + j;
      if (h > a) p.home += pr;
      else if (h === a) p.draw += pr;
      else p.away += pr;
      if (h > 0 && a > 0) p.btts += pr;
      for (const line of OU_LINES) if (h + a > line) p.totals[line] += pr;
    }
  }
  return p;
}

// Conversion probabilité -> cote décimale avec marge ; null si l'issue est quasi certaine
function toOdd(prob, margin) {
  if (prob < 0.02 || prob > 0.97) return null;
  const odd = 1 / (prob * (1 + margin));
  return Math.max(1.01, Math.min(51, Math.round(odd * 100) / 100));
}

// Cote américaine (+160 / -135) -> probabilité implicite
function americanToProb(ml) {
  const n = Number(String(ml).replace('+', ''));
  if (!Number.isFinite(n) || n === 0) return null;
  return n > 0 ? 100 / (n + 100) : -n / (-n + 100);
}

const decimalToProb = (d) => (Number(d) > 1 ? 1 / Number(d) : null);

// Version allégée (1X2 uniquement) utilisée par la calibration
function prob1x2(ph, pa) {
  let home = 0;
  let draw = 0;
  let away = 0;
  for (let i = 0; i <= MAX_GOALS; i++) {
    for (let j = 0; j <= MAX_GOALS; j++) {
      const pr = ph[i] * pa[j];
      if (i > j) home += pr;
      else if (i === j) draw += pr;
      else away += pr;
    }
  }
  return { home, draw, away };
}

/**
 * Trouve les lambdas qui reproduisent au mieux les probabilités 1X2 (sans marge) du marché.
 * Recherche en grille simple : rapide (~2500 évaluations) et suffisant pour ce besoin.
 */
function fitLambdas(pHome, pDraw, pAway) {
  const sum = pHome + pDraw + pAway;
  const t = { h: pHome / sum, d: pDraw / sum, a: pAway / sum };
  let best = { lh: BASE_HOME, la: BASE_AWAY, err: Infinity };
  const scan = (fromH, toH, fromA, toA, step) => {
    for (let lh = fromH; lh <= toH + 1e-9; lh += step) {
      const ph = poissonPmf(lh);
      for (let la = fromA; la <= toA + 1e-9; la += step) {
        const p = prob1x2(ph, poissonPmf(la));
        const err = (p.home - t.h) ** 2 + (p.draw - t.d) ** 2 + (p.away - t.a) ** 2;
        if (err < best.err) best = { lh, la, err };
      }
    }
  };
  // Recherche grossière puis affinage autour du meilleur point
  scan(0.2, 4.0, 0.2, 4.0, 0.2);
  const { lh: h0, la: a0 } = best;
  scan(Math.max(0.1, h0 - 0.2), h0 + 0.2, Math.max(0.1, a0 - 0.2), a0 + 0.2, 0.02);
  return { lh: Math.round(best.lh * 100) / 100, la: Math.round(best.la * 100) / 100 };
}

function lambdasFromStrength(home, away) {
  return {
    lh: BASE_HOME * Number(home.attack || 1) * Number(away.defense || 1),
    la: BASE_AWAY * Number(away.attack || 1) * Number(home.defense || 1),
  };
}

/**
 * Génère toutes les cotes d'un match.
 * @returns {Array<{type, line, odds: {selection: value|null}}>}
 */
function buildMarkets({ lh, la, minute = 0, homeScore = 0, awayScore = 0, live = false, margin = 0.07 }) {
  let rh = lh;
  let ra = la;
  if (live) {
    const remaining = Math.max(0, (95 - Math.min(minute || 0, 95)) / 95);
    rh = lh * remaining;
    ra = la * remaining;
  }
  const p = probabilities(rh, ra, live ? homeScore : 0, live ? awayScore : 0);
  const markets = [
    { type: '1x2', line: 0, odds: { 1: toOdd(p.home, margin), X: toOdd(p.draw, margin), 2: toOdd(p.away, margin) } },
    {
      type: 'double_chance', line: 0,
      odds: { '1X': toOdd(p.home + p.draw, margin), 12: toOdd(p.home + p.away, margin), X2: toOdd(p.draw + p.away, margin) },
    },
    { type: 'btts', line: 0, odds: { yes: toOdd(p.btts, margin), no: toOdd(1 - p.btts, margin) } },
  ];
  for (const line of OU_LINES) {
    markets.push({
      type: 'over_under', line,
      odds: { over: toOdd(p.totals[line], margin), under: toOdd(1 - p.totals[line], margin) },
    });
  }
  return markets;
}

/** Résultat d'une sélection selon le score final */
function resolveSelection(type, line, selection, home, away) {
  const total = home + away;
  switch (type) {
    case '1x2':
      return (selection === '1' && home > away) || (selection === 'X' && home === away) || (selection === '2' && home < away);
    case 'double_chance':
      return (selection === '1X' && home >= away) || (selection === '12' && home !== away) || (selection === 'X2' && home <= away);
    case 'btts':
      return selection === 'yes' ? home > 0 && away > 0 : !(home > 0 && away > 0);
    case 'over_under':
      return selection === 'over' ? total > Number(line) : total < Number(line);
    default:
      return false;
  }
}

module.exports = {
  buildMarkets, fitLambdas, lambdasFromStrength, americanToProb, decimalToProb, resolveSelection, probabilities,
};
