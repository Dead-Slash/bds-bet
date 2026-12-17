// Aléatoire des jeux démo : tirages avec crypto (jamais Math.random), et générateur déterministe
// uniquement pour les programmes des virtuels (mêmes matchs/cotes pour tous pendant une minute).
const crypto = require('crypto');
const { badRequest } = require('../../utils/errors');

const int = (min, max) => crypto.randomInt(min, max + 1); // bornes incluses
const float = () => crypto.randomInt(0, 2 ** 48 - 1) / 2 ** 48; // [0, 1)

function weighted(weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = float() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = int(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Poisson (Knuth) : nombre de buts d'un match virtuel
function poisson(lambda) {
  const l = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= float();
  } while (p > l);
  return k - 1;
}

// mulberry32 : générateur déterministe à partir d'une graine
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hashSeed = (str) => crypto.createHash('sha256').update(str).digest().readUInt32BE(0);

// Montant misé valide : > 0, 2 décimales max
function amount(v, min = 0.1) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > 1e8 || Math.abs(Math.round(n * 100) - n * 100) > 1e-6) throw badRequest('INVALID_BET');
  return Math.round(n * 100) / 100;
}

module.exports = { int, float, weighted, shuffle, poisson, seeded, hashSeed, amount };
