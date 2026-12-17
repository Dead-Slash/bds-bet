// Analyse des réponses API-Football (format documenté v3) sans appel réseau
const { _parse } = require('../src/providers/apiFootball');

const fixture = {
  fixture: { id: 1035001, date: '2026-09-27T19:00:00+00:00', status: { short: '2H', elapsed: 67 } },
  league: { id: 202, name: 'Ligue 1', country: 'Tunisia', logo: 'https://media.api-sports.io/football/leagues/202.png' },
  teams: { home: { id: 980, name: 'Esperance Tunis', logo: 'e.png' }, away: { id: 983, name: 'Club Africain', logo: 'c.png' } },
  goals: { home: 2, away: 1 },
  statistics: [
    { team: { id: 980 }, statistics: [{ type: 'Ball Possession', value: '58%' }, { type: 'Total Shots', value: 11 }, { type: 'Shots on Goal', value: 5 }, { type: 'Corner Kicks', value: 6 }, { type: 'Fouls', value: 9 }, { type: 'Yellow Cards', value: 2 }, { type: 'Red Cards', value: null }] },
    { team: { id: 983 }, statistics: [{ type: 'Ball Possession', value: '42%' }, { type: 'Total Shots', value: 7 }, { type: 'Shots on Goal', value: 2 }, { type: 'Corner Kicks', value: 3 }, { type: 'Fouls', value: 12 }, { type: 'Yellow Cards', value: 3 }] },
  ],
  events: [
    { time: { elapsed: 12 }, team: { id: 980 }, player: { name: 'A. Joueur' }, type: 'Goal', detail: 'Normal Goal' },
    { time: { elapsed: 40 }, team: { id: 983 }, player: { name: 'B. Joueur' }, type: 'Card', detail: 'Yellow Card' },
    { time: { elapsed: 55 }, team: { id: 983 }, player: { name: 'C. Joueur' }, type: 'Var', detail: 'Goal cancelled' },
  ],
};

test('match live : statut, minute, score, compétition et cotes réelles', () => {
  const odds = new Map([[1035001, { home: 0.5, draw: 0.3, away: 0.25 }]]);
  const m = _parse.mapFixture(fixture, odds);
  expect(m).toMatchObject({
    externalId: '1035001', status: 'live', minute: 67, homeScore: 2, awayScore: 1,
    league: { externalId: 'af-202', name: 'Ligue 1', country: 'Tunisia' },
    home: { externalId: '980', name: 'Esperance Tunis' },
  });
  expect(m.marketProbs).toEqual({ home: 0.5, draw: 0.3, away: 0.25 });
  expect(_parse.mapFixture({ ...fixture, fixture: { ...fixture.fixture, status: { short: 'HT', elapsed: 45 } } }, null).status).toBe('halftime');
  expect(_parse.mapFixture({ ...fixture, league: { ...fixture.league, country: 'World' } }, null).league.country).toBe('International');
});

test('statistiques et événements du Live Info', () => {
  const d = _parse.parseFixtureDetail(fixture);
  expect(d.stats.home).toMatchObject({ possession: 58, shots: 11, shotsOnTarget: 5, corners: 6, yellow: 2, freeKicks: 12 });
  expect(d.stats.away).toMatchObject({ possession: 42, freeKicks: 9 });
  expect(d.stats.home.red).toBeUndefined();
  expect(d.events.map((e) => [e.type, e.side, e.minute])).toEqual([['goal', 'home', 12], ['yellow', 'away', 40]]);
  expect(d.events[0].x).toBeNull();
});
