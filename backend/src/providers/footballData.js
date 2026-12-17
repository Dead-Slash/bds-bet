/**
 * Fournisseur football-data.org (plan gratuit : 12 compétitions, 10 requêtes/min, pas de cotes).
 * Les cotes sont alors entièrement générées par le moteur interne.
 */
const env = require('../config/env');

const BASE = 'https://api.football-data.org/v4';

async function get(path) {
  const res = await fetch(`${BASE}${path}`, { headers: { 'X-Auth-Token': env.footballDataKey } });
  if (!res.ok) throw new Error(`football-data ${res.status} ${path}`);
  return res.json();
}

const STATUS = {
  SCHEDULED: 'scheduled', TIMED: 'scheduled', IN_PLAY: 'live', PAUSED: 'halftime', FINISHED: 'finished',
  AWARDED: 'finished', POSTPONED: 'postponed', SUSPENDED: 'postponed', CANCELLED: 'cancelled',
};

function mapMatch(m) {
  const status = STATUS[m.status] || 'scheduled';
  const ft = m.score && m.score.fullTime;
  const started = ['live', 'halftime', 'finished'].includes(status);
  return {
    externalId: String(m.id),
    league: {
      externalId: m.competition.code, name: m.competition.name,
      country: m.area ? m.area.name : null, logo: m.competition.emblem || null,
    },
    home: { externalId: String(m.homeTeam.id), name: m.homeTeam.name, logo: m.homeTeam.crest || null },
    away: { externalId: String(m.awayTeam.id), name: m.awayTeam.name, logo: m.awayTeam.crest || null },
    startTime: new Date(m.utcDate),
    status,
    minute: m.minute ? Number(m.minute) : null,
    homeScore: started && ft ? ft.home ?? 0 : null,
    awayScore: started && ft ? ft.away ?? 0 : null,
    marketProbs: null,
  };
}

const iso = (d) => d.toISOString().slice(0, 10);

module.exports = {
  name: 'footballdata',

  async fetchFixtures(leagues) {
    const from = iso(new Date());
    const to = iso(new Date(Date.now() + 9 * 86400000)); // fenêtre max 10 jours
    const data = await get(`/matches?competitions=${leagues.join(',')}&dateFrom=${from}&dateTo=${to}`);
    return (data.matches || []).map(mapMatch);
  },

  async fetchLive(leagues) {
    const from = iso(new Date(Date.now() - 86400000));
    const to = iso(new Date(Date.now() + 86400000));
    const data = await get(`/matches?competitions=${leagues.join(',')}&dateFrom=${from}&dateTo=${to}`);
    return (data.matches || []).map(mapMatch);
  },
};
