/**
 * Fournisseur fictif pour le développement hors-ligne.
 * Génère des matchs déterministes toutes les 2 heures et simule leur déroulement en temps réel
 * (un match dure 105 minutes réelles : 45 + 15 de pause + 45).
 */
const LEAGUES = [
  { externalId: 'mock-l1', name: 'BDS Premier League', country: 'Mock', teams: ['Lions FC', 'Eagles United', 'Sharks City', 'Wolves Athletic', 'Tigers SC', 'Falcons FC', 'Bears Town', 'Panthers Club'] },
  { externalId: 'mock-l2', name: 'BDS Champions Cup', country: 'Mock', teams: ['Real Atlas', 'Dynamo Carthage', 'Olympic Nile', 'Sporting Sahara', 'Inter Medina', 'AC Kasbah'] },
];

// PRNG déterministe (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SLOT_MS = 2 * 3600 * 1000;

function goalMinutes(rand, lambda) {
  const mins = [];
  for (let m = 1; m <= 90; m++) if (rand() < lambda / 90) mins.push(m);
  return mins;
}

function buildMatch(league, li, slot, k) {
  const n = league.teams.length;
  const rand = rng(slot * 97 + li * 13 + k);
  const hi = Math.floor(rand() * n);
  let ai = Math.floor(rand() * (n - 1));
  if (ai >= hi) ai += 1;
  const start = new Date(slot * SLOT_MS + k * 15 * 60000);
  const homeGoals = goalMinutes(rand, 1.2 + (n - hi) * 0.08);
  const awayGoals = goalMinutes(rand, 0.9 + (n - ai) * 0.08);

  const elapsed = (Date.now() - start.getTime()) / 60000;
  let status = 'scheduled';
  let minute = null;
  if (elapsed >= 105) { status = 'finished'; minute = 90; }
  else if (elapsed >= 60) { status = 'live'; minute = Math.floor(elapsed - 15); }
  else if (elapsed >= 45) { status = 'halftime'; minute = 45; }
  else if (elapsed >= 0) { status = 'live'; minute = Math.floor(elapsed) + 1; }
  const started = status !== 'scheduled';

  return {
    externalId: `mock-${slot}-${li}-${k}`,
    league: { externalId: league.externalId, name: league.name, country: league.country, logo: null },
    home: { externalId: `mock-${li}-${hi}`, name: league.teams[hi], logo: null },
    away: { externalId: `mock-${li}-${ai}`, name: league.teams[ai], logo: null },
    startTime: start,
    status,
    minute,
    homeScore: started ? homeGoals.filter((m) => m <= minute).length : null,
    awayScore: started ? awayGoals.filter((m) => m <= minute).length : null,
    marketProbs: null,
    goals: { home: homeGoals, away: awayGoals },
  };
}

// Actions simulées minute par minute (déterministes), alignées sur les buts du match
const MOCK_ACTIONS = [
  ['freeKick', 0.2], ['shotOff', 0.1], ['shotOn', 0.07], ['shotBlocked', 0.05], ['corner', 0.08], ['offside', 0.03], ['yellow', 0.03],
];

function buildStats(m, seed) {
  const rand = rng(seed);
  const stats = {
    home: { possession: 0, shots: 0, shotsOnTarget: 0, corners: 0, fouls: 0, freeKicks: 0, yellow: 0, red: 0, offsides: 0 },
    away: { possession: 0, shots: 0, shotsOnTarget: 0, corners: 0, fouls: 0, freeKicks: 0, yellow: 0, red: 0, offsides: 0 },
  };
  const events = [];
  const upTo = m.minute || 0;
  const bias = 0.45 + rand() * 0.1; // part de possession de l'équipe à domicile
  for (let min = 1; min <= upTo; min++) {
    for (const [type, p] of MOCK_ACTIONS) {
      if (rand() >= p) continue;
      const side = rand() < bias + 0.05 ? 'home' : 'away';
      const other = side === 'home' ? 'away' : 'home';
      const x = Math.round((type === 'freeKick' ? 20 + rand() * 70 : 70 + rand() * 29) * 10) / 10;
      const y = type === 'corner' ? (rand() < 0.5 ? 1 : 99) : Math.round((10 + rand() * 80) * 10) / 10;
      events.push({ type, side, minute: min, text: null, x, y });
      const st = stats[side];
      if (type === 'freeKick') { st.freeKicks++; stats[other].fouls++; }
      if (type === 'shotOff' || type === 'shotBlocked') st.shots++;
      if (type === 'shotOn') { st.shots++; st.shotsOnTarget++; }
      if (type === 'corner') st.corners++;
      if (type === 'offside') st.offsides++;
      if (type === 'yellow') st.yellow++;
    }
    for (const side of ['home', 'away']) {
      if (m.goals[side].includes(min)) {
        stats[side].shots++;
        stats[side].shotsOnTarget++;
        events.push({ type: 'goal', side, minute: min, text: null, x: 94, y: 50 });
      }
    }
  }
  stats.home.possession = Math.round(bias * 1000) / 10;
  stats.away.possession = Math.round((100 - bias * 100) * 10) / 10;
  return { stats, events: events.slice(-40), colors: { home: '#d6003d', away: '#f0f0f0' } };
}

function generate(fromSlot, toSlot) {
  const out = [];
  for (let slot = fromSlot; slot <= toSlot; slot++) {
    LEAGUES.forEach((league, li) => {
      for (let k = 0; k < 2; k++) out.push(buildMatch(league, li, slot, k));
    });
  }
  return out;
}

const currentSlot = () => Math.floor(Date.now() / SLOT_MS);

module.exports = {
  name: 'mock',
  async fetchFixtures() {
    const s = currentSlot();
    return generate(s - 2, s + 24);
  },
  async fetchLive() {
    const s = currentSlot();
    return generate(s - 2, s + 1);
  },
  async fetchStats(match) {
    const [, slot, li, k] = String(match.externalId).split('-').map(Number);
    const m = buildMatch(LEAGUES[li], li, slot, k);
    return buildStats(m, slot * 31 + li * 7 + k);
  },
};
