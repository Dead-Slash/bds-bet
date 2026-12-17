// Tests d'intégration : hiérarchie, transferts, limites, paris, règlement, commissions.
// Utilise une base dédiée `bdsbet_test` (recréée à chaque exécution) et le fournisseur mock.
process.env.DB_NAME = 'bdsbet_test';
process.env.FIXTURE_PROVIDER = 'mock';
process.env.NODE_ENV = 'test';

const { execSync } = require('child_process');
const path = require('path');
const request = require('supertest');

execSync('node src/scripts/seed.js', { cwd: path.join(__dirname, '..'), env: process.env, stdio: 'ignore' });

const app = require('../src/app');
const { pool, query } = require('../src/config/db');
const syncService = require('../src/services/syncService');
const settingsService = require('../src/services/settingsService');

const api = () => request(app);
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function login(username, password, portal = username.startsWith('player') ? 'player' : 'staff') {
  const res = await api().post('/api/auth/login').send({ username, password, portal });
  expect(res.status).toBe(200);
  return res.body.accessToken;
}

let sa, adminToken, admin, player, playerToken, admin2Token, upcoming;

beforeAll(async () => {
  await settingsService.update({ live_bet_delay: 0 });
  await syncService.syncFixtures();
  sa = await login('superadmin', 'superadmin123');
});

afterAll(async () => {
  await pool.end();
});

const balanceOf = async (id) => (await query('SELECT balance FROM users WHERE id = ?', [id]))[0].balance;

describe('authentification', () => {
  test('le refresh token restaure la session et tourne', async () => {
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ username: 'superadmin', password: 'superadmin123', portal: 'staff' });
    expect(login.status).toBe(200);
    const r1 = await agent.post('/api/auth/refresh');
    expect(r1.status).toBe(200);
    expect(r1.body.user.username).toBe('superadmin');
    const me = await agent.get('/api/auth/me').set(auth(r1.body.accessToken));
    expect(me.body.user.role).toBe('superadmin');
    expect((await agent.post('/api/auth/refresh')).status).toBe(200);
  });

  test('mauvais mot de passe refusé', async () => {
    const res = await api().post('/api/auth/login').send({ username: 'superadmin', password: 'nope', portal: 'staff' });
    expect(res.status).toBe(401);
  });

  test('le site joueur refuse les comptes staff, et le portail est obligatoire', async () => {
    const staffOnPlayer = await api().post('/api/auth/login').send({ username: 'superadmin', password: 'superadmin123', portal: 'player' });
    expect(staffOnPlayer.status).toBe(401);
    expect(staffOnPlayer.body.error.code).toBe('INVALID_CREDENTIALS');
    const noPortal = await api().post('/api/auth/login').send({ username: 'superadmin', password: 'superadmin123' });
    expect(noPortal.status).toBe(400);
  });
});

describe('hiérarchie et crédit', () => {
  test('superadmin crée un admin avec un solde initial', async () => {
    const res = await api().post('/api/users').set(auth(sa))
      .send({ username: 'admin1', password: 'admin123', role: 'admin', initial_balance: 1000 });
    expect(res.status).toBe(201);
    admin = res.body;
    expect(admin.balance).toBe(1000);
    adminToken = await login('admin1', 'admin123');
  });

  test("l'admin crée un joueur et le recharge depuis son solde", async () => {
    const res = await api().post('/api/users').set(auth(adminToken)).send({ username: 'player1', password: 'player123', initial_balance: 0 });
    expect(res.status).toBe(201);
    player = res.body;
    expect(player.role).toBe('player');
    expect(player.parent_id).toBe(admin.id);

    const dep = await api().post(`/api/users/${player.id}/deposit`).set(auth(adminToken)).send({ amount: 200 });
    expect(dep.status).toBe(200);
    expect(await balanceOf(admin.id)).toBe(800);
    expect(await balanceOf(player.id)).toBe(200);
    playerToken = await login('player1', 'player123');
    const playerOnStaff = await api().post('/api/auth/login').send({ username: 'player1', password: 'player123', portal: 'staff' });
    expect(playerOnStaff.status).toBe(401);
  });

  test("l'admin ne peut pas déposer plus que son solde", async () => {
    const res = await api().post(`/api/users/${player.id}/deposit`).set(auth(adminToken)).send({ amount: 5000 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INSUFFICIENT_BALANCE');
  });

  test("l'admin reprend du crédit au joueur (retour sur son solde)", async () => {
    const res = await api().post(`/api/users/${player.id}/withdraw`).set(auth(adminToken)).send({ amount: 50 });
    expect(res.status).toBe(200);
    expect(await balanceOf(admin.id)).toBe(850);
    expect(await balanceOf(player.id)).toBe(150);
  });

  test("un admin ne peut pas gérer les joueurs d'un autre admin", async () => {
    await api().post('/api/users').set(auth(sa)).send({ username: 'admin2', password: 'admin123', role: 'admin', initial_balance: 100 });
    admin2Token = await login('admin2', 'admin123');
    const res = await api().post(`/api/users/${player.id}/deposit`).set(auth(admin2Token)).send({ amount: 10 });
    expect(res.status).toBe(403);
    const list = await api().get('/api/users').set(auth(admin2Token));
    expect(list.body.items.find((u) => u.id === player.id)).toBeUndefined();
  });

  test('un admin ne peut pas créer un admin', async () => {
    const res = await api().post('/api/users').set(auth(adminToken)).send({ username: 'x_admin', password: 'admin123', role: 'admin', initial_balance: 0 });
    expect(res.status).toBe(403);
  });

  test('un joueur ne peut pas accéder à la gestion', async () => {
    const res = await api().get('/api/users').set(auth(playerToken));
    expect(res.status).toBe(403);
  });

  test("le solde initial est obligatoire et ne peut dépasser le solde de l'admin", async () => {
    const missing = await api().post('/api/users').set(auth(adminToken)).send({ username: 'nobal', password: 'player123' });
    expect(missing.status).toBe(400);
    const tooMuch = await api().post('/api/users').set(auth(adminToken)).send({ username: 'rich', password: 'player123', initial_balance: 999999 });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.error.code).toBe('INSUFFICIENT_BALANCE');
    const [row] = await query('SELECT id FROM users WHERE username = ?', ['rich']);
    expect(row).toBeUndefined();
  });

  test('bannissement : un admin ne bannit que ses joueurs, le superadmin bannit tout le monde', async () => {
    const other = await api().patch(`/api/users/${player.id}`).set(auth(admin2Token)).send({ status: 'blocked' });
    expect(other.status).toBe(403);
    const self = await api().patch(`/api/users/${admin.id}`).set(auth(adminToken)).send({ status: 'blocked' });
    expect(self.status).toBe(403);

    const ban = await api().patch(`/api/users/${player.id}`).set(auth(adminToken)).send({ status: 'blocked' });
    expect(ban.status).toBe(200);
    expect((await api().get('/api/auth/me').set(auth(playerToken))).status).toBe(403);
    await api().patch(`/api/users/${player.id}`).set(auth(adminToken)).send({ status: 'active' });
    expect((await api().get('/api/auth/me').set(auth(playerToken))).status).toBe(200);

    const [a2] = await query('SELECT id FROM users WHERE username = ?', ['admin2']);
    const banAdmin = await api().patch(`/api/users/${a2.id}`).set(auth(sa)).send({ status: 'blocked' });
    expect(banAdmin.status).toBe(200);
    expect((await api().get('/api/users').set(auth(admin2Token))).status).toBe(403);
    await api().patch(`/api/users/${a2.id}`).set(auth(sa)).send({ status: 'active' });
  });
});

describe('paris', () => {
  const pick = (m, selection = '1') => {
    const o = m.mainMarket.odds.find((x) => x.selection === selection);
    return { oddId: o.id, odds: o.value };
  };

  beforeAll(async () => {
    const res = await api().get('/api/public/matches?type=upcoming');
    upcoming = res.body.filter((m) => m.mainMarket && m.mainMarket.status === 'open');
    expect(upcoming.length).toBeGreaterThan(3);
  });

  test('limite de gain du groupe (admin) appliquée', async () => {
    await api().put(`/api/superadmin/admins/${admin.id}/settings`).set(auth(sa))
      .send({ commission_mode: 'stake', commission_rate: 10, max_win_group: 20 });
    const res = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 50, selections: [pick(upcoming[0])] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MAX_WIN_EXCEEDED');
  });

  test('la limite individuelle du joueur est prioritaire sur celle du groupe', async () => {
    await api().put(`/api/superadmin/players/${player.id}/limits`).set(auth(sa)).send({ max_win: 10000 });
    const res = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 10, selections: [pick(upcoming[0])] });
    expect(res.status).toBe(201);
    expect(res.body.type).toBe('single');
    expect(await balanceOf(player.id)).toBe(140);
  });

  test('refus si la cote envoyée ne correspond plus', async () => {
    const sel = pick(upcoming[1]);
    const res = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 5, selections: [{ ...sel, odds: sel.odds + 0.5 }] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ODDS_CHANGED');
  });

  test('refus de deux sélections du même match', async () => {
    const res = await api().post('/api/bets').set(auth(playerToken))
      .send({ stake: 5, selections: [pick(upcoming[1], '1'), pick(upcoming[1], '2')] });
    expect(res.body.error.code).toBe('SAME_MATCH_COMBO');
  });

  test('combiné gagnant réglé et crédité', async () => {
    const [m1, m2] = [upcoming[2], upcoming[3]];
    const s1 = pick(m1, '1');
    const s2 = pick(m2, '1');
    const res = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 20, selections: [s1, s2] });
    expect(res.status).toBe(201);
    expect(res.body.type).toBe('combo');
    const before = await balanceOf(player.id);

    await api().post(`/api/superadmin/matches/${m1.id}/result`).set(auth(sa)).send({ status: 'finished', home_score: 2, away_score: 0 });
    let bet = (await api().get(`/api/bets/${res.body.id}`).set(auth(playerToken))).body;
    expect(bet.status).toBe('pending');

    await api().post(`/api/superadmin/matches/${m2.id}/result`).set(auth(sa)).send({ status: 'finished', home_score: 1, away_score: 0 });
    bet = (await api().get(`/api/bets/${res.body.id}`).set(auth(playerToken))).body;
    expect(bet.status).toBe('won');
    const expected = Math.round(20 * Math.round(s1.odds * s2.odds * 100) / 100 * 100) / 100;
    expect(bet.payout).toBeCloseTo(expected, 2);
    expect(await balanceOf(player.id)).toBeCloseTo(before + expected, 2);
  });

  test('match annulé => ticket remboursé', async () => {
    const m = upcoming[4];
    const res = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 5, selections: [pick(m, 'X')] });
    const before = await balanceOf(player.id);
    await api().post(`/api/superadmin/matches/${m.id}/result`).set(auth(sa)).send({ status: 'cancelled' });
    const bet = (await api().get(`/api/bets/${res.body.id}`).set(auth(playerToken))).body;
    expect(bet.status).toBe('refunded');
    expect(await balanceOf(player.id)).toBeCloseTo(before + 5, 2);
  });

  test('pari perdu', async () => {
    const m = upcoming[5];
    const res = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 5, selections: [pick(m, '2')] });
    await api().post(`/api/superadmin/matches/${m.id}/result`).set(auth(sa)).send({ status: 'finished', home_score: 3, away_score: 1 });
    const bet = (await api().get(`/api/bets/${res.body.id}`).set(auth(playerToken))).body;
    expect(bet.status).toBe('lost');
    expect(bet.payout).toBe(0);
  });

  test("l'admin ne voit que les tickets de ses joueurs", async () => {
    const mine = await api().get('/api/bets').set(auth(adminToken));
    expect(mine.body.total).toBe(4);
    const other = await api().get('/api/bets').set(auth(admin2Token));
    expect(other.body.total).toBe(0);
  });
});

describe('commissions', () => {
  test('commission sur mises (10 %) générée puis payée', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const gen = await api().post('/api/superadmin/commissions/generate').set(auth(sa)).send({ start: today, end: today });
    const c = gen.body.find((x) => x.adminId === admin.id);
    // mises non remboursées : 10 + 20 + 5 = 35 -> 3.50
    expect(c.base).toBe(35);
    expect(c.amount).toBe(3.5);

    const list = await api().get(`/api/superadmin/commissions?adminId=${admin.id}`).set(auth(sa));
    const before = await balanceOf(admin.id);
    const pay = await api().post(`/api/superadmin/commissions/${list.body[0].id}/pay`).set(auth(sa));
    expect(pay.status).toBe(200);
    expect(await balanceOf(admin.id)).toBeCloseTo(before + 3.5, 2);
    const again = await api().post(`/api/superadmin/commissions/${list.body[0].id}/pay`).set(auth(sa));
    expect(again.body.error.code).toBe('ALREADY_PAID');
  });
});

describe('sportsbook : live info, combinés du jour, outils', () => {
  const statsService = require('../src/services/statsService');
  const { resolveSelection } = require('../src/services/oddsEngine');

  test('stats live récupérées pour les matchs en cours', async () => {
    const n = await statsService.syncLiveStats({ all: true });
    expect(n).toBeGreaterThan(0);
    const live = (await api().get('/api/public/matches?type=live')).body[0];
    const res = await api().get(`/api/public/matches/${live.id}/stats`);
    expect(res.status).toBe(200);
    expect(res.body.stats.home).toHaveProperty('shots');
    expect(Array.isArray(res.body.events)).toBe(true);
  });

  test('combinés du jour désactivés par défaut', async () => {
    const res = await api().get('/api/public/promotions');
    expect(res.body.enabled).toBe(false);
    expect(res.body.items).toEqual([]);
  });

  test('combiné du jour : boost réel appliqué, sélections non modifiables, gain boosté payé', async () => {
    await api().put('/api/superadmin/settings').set(auth(sa)).send({
      promo_enabled: 1, promo_boost_pct: 20, promo_count: 3, promo_legs: 2, promo_min_odd: 1.01, promo_max_odd: 50, promo_horizon_hours: 168,
    });
    const list = await api().get('/api/public/promotions');
    expect(list.body.enabled).toBe(true);
    const promo = list.body.items[0];
    expect(promo.legs).toHaveLength(2);
    expect(promo.boostedOdds).toBeCloseTo(promo.totalOdds * 1.2, 1);

    const selections = promo.legs.map((l) => ({ oddId: l.oddId, odds: l.odds }));
    const tampered = await api().post('/api/bets').set(auth(playerToken))
      .send({ stake: 2, promotionId: promo.id, selections: selections.slice(0, 1) });
    expect(tampered.body.error.code).toBe('PROMO_SELECTIONS');

    const res = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 2, promotionId: promo.id, selections });
    expect(res.status).toBe(201);
    expect(Number(res.body.boost_pct)).toBe(20);
    const product = promo.legs.reduce((a, l) => a * l.odds, 1);
    expect(Number(res.body.total_odds)).toBeCloseTo(Math.round(product * 1.2 * 100) / 100, 2);

    // Résultats qui font gagner chaque sélection
    const before = await balanceOf(player.id);
    for (const l of promo.legs) {
      let score = null;
      for (let h = 0; h <= 5 && !score; h++) {
        for (let a = 0; a <= 5 && !score; a++) if (resolveSelection(l.marketType, l.marketLine, l.selection, h, a)) score = [h, a];
      }
      await api().post(`/api/superadmin/matches/${l.match.id}/result`).set(auth(sa))
        .send({ status: 'finished', home_score: score[0], away_score: score[1] });
    }
    const bet = (await api().get(`/api/bets/${res.body.id}`).set(auth(playerToken))).body;
    expect(bet.status).toBe('won');
    expect(Number(bet.payout)).toBeCloseTo(Math.min(Math.round(2 * product * 1.2 * 100) / 100, Number(bet.potential_win)), 1);
    expect(await balanceOf(player.id)).toBeCloseTo(before + Number(bet.payout), 2);

    // Vérificateur de ticket : statut visible, joueur jamais exposé
    const check = await api().get(`/api/public/bets/check/${bet.code}`);
    expect(check.body.status).toBe('won');
    expect(check.body.selections).toHaveLength(2);
    expect(check.body).not.toHaveProperty('player_id');
    expect(check.body).not.toHaveProperty('player_username');
  });

  test('coupon réservé : réservation puis rechargement', async () => {
    const open = (await api().get('/api/public/matches?type=upcoming')).body.filter((m) => m.mainMarket && m.mainMarket.status === 'open');
    const oddIds = open.slice(0, 2).map((m) => m.mainMarket.odds[0].id);
    const booked = await api().post('/api/public/bookings').send({ oddIds });
    expect(booked.status).toBe(201);
    const loaded = await api().get(`/api/public/bookings/${booked.body.code}`);
    expect(loaded.body.selections.map((s) => s.oddId).sort()).toEqual([...oddIds].sort());
    expect((await api().get('/api/public/bookings/ZZZZZZZZ')).status).toBe(404);
  });

  test('générateur de pari : combiné proche de la cote visée', async () => {
    const res = await api().get('/api/public/generate?targetOdds=6&type=prematch&minOdd=1.2&maxOdd=5');
    expect(res.status).toBe(200);
    expect(res.body.selections.length).toBeGreaterThan(0);
    const matches = res.body.selections.map((s) => s.match.id);
    expect(new Set(matches).size).toBe(matches.length);
    expect(res.body.totalOdds).toBeGreaterThan(1);
  });
});

describe('cash-out', () => {
  const pick = (m, selection = '1') => {
    const o = m.mainMarket.odds.find((x) => x.selection === selection);
    return { oddId: o.id, odds: o.value };
  };
  let open;

  beforeAll(async () => {
    const res = await api().get('/api/public/matches?type=upcoming');
    open = res.body.filter((m) => m.mainMarket && m.mainMarket.status === 'open').slice(-3);
    expect(open.length).toBe(3);
  });

  test('combiné avec une sélection gagnée : montant proposé, encaissé, puis jamais réglé à nouveau', async () => {
    const [m1, m2] = open;
    const s1 = pick(m1, '1');
    const s2 = pick(m2, '1');
    const placed = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 10, selections: [s1, s2] });
    expect(placed.status).toBe(201);
    await api().post(`/api/superadmin/matches/${m1.id}/result`).set(auth(sa)).send({ status: 'finished', home_score: 1, away_score: 0 });

    // Match 2 pas encore commencé : pas de cash-out avant le coup d'envoi
    let bet = (await api().get(`/api/bets/${placed.body.id}`).set(auth(playerToken))).body;
    expect(bet.cashout).toBeUndefined();
    const notLive = await api().post(`/api/bets/${bet.id}/cashout`).set(auth(playerToken)).send({});
    expect(notLive.body.error.code).toBe('CASHOUT_NOT_LIVE');

    await query("UPDATE matches SET status = 'live', minute = 30 WHERE id = ?", [m2.id]);
    await settingsService.update({ cashout_margin_pct: 10 });
    bet = (await api().get(`/api/bets/${placed.body.id}`).set(auth(playerToken))).body;
    // sélection 1 gagnée (cote actuelle 1), sélection 2 inchangée => mise × cote 1 × (1 − 10 %)
    expect(bet.cashout).toBeCloseTo(Math.round(10 * s1.odds * 0.9 * 100) / 100, 2);

    const tooHigh = await api().post(`/api/bets/${bet.id}/cashout`).set(auth(playerToken)).send({ expected: bet.cashout + 1 });
    expect(tooHigh.body.error.code).toBe('CASHOUT_CHANGED');
    expect(tooHigh.body.error.details.value).toBeCloseTo(bet.cashout, 2);

    const staff = await api().post(`/api/bets/${bet.id}/cashout`).set(auth(adminToken)).send({});
    expect(staff.status).toBe(403);

    const before = await balanceOf(player.id);
    const res = await api().post(`/api/bets/${bet.id}/cashout`).set(auth(playerToken)).send({ expected: bet.cashout });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cashed_out');
    expect(await balanceOf(player.id)).toBeCloseTo(before + bet.cashout, 2);

    const again = await api().post(`/api/bets/${bet.id}/cashout`).set(auth(playerToken)).send({});
    expect(again.body.error.code).toBe('CASHOUT_UNAVAILABLE');

    await api().post(`/api/superadmin/matches/${m2.id}/result`).set(auth(sa)).send({ status: 'finished', home_score: 2, away_score: 0 });
    const after = (await api().get(`/api/bets/${bet.id}`).set(auth(playerToken))).body;
    expect(after.status).toBe('cashed_out');
    expect(after.payout).toBeCloseTo(bet.cashout, 2);
    expect(await balanceOf(player.id)).toBeCloseTo(before + bet.cashout, 2);
  });

  test('indisponible si le marché est suspendu ou si le cash-out est désactivé', async () => {
    const m = open[2];
    const placed = await api().post('/api/bets').set(auth(playerToken)).send({ stake: 5, selections: [pick(m, 'X')] });
    await query("UPDATE matches SET status = 'live', minute = 60 WHERE id = ?", [m.id]);
    await query("UPDATE markets SET status = 'suspended' WHERE id = ?", [m.mainMarket.id]);
    let bet = (await api().get(`/api/bets/${placed.body.id}`).set(auth(playerToken))).body;
    expect(bet.cashout).toBeNull();
    const res = await api().post(`/api/bets/${bet.id}/cashout`).set(auth(playerToken)).send({});
    expect(res.body.error.code).toBe('CASHOUT_UNAVAILABLE');

    await query("UPDATE markets SET status = 'open' WHERE id = ?", [m.mainMarket.id]);
    await settingsService.update({ cashout_enabled: 0 });
    bet = (await api().get(`/api/bets/${placed.body.id}`).set(auth(playerToken))).body;
    expect(bet.cashout).toBeUndefined();
    const off = await api().post(`/api/bets/${bet.id}/cashout`).set(auth(playerToken)).send({});
    expect(off.body.error.code).toBe('CASHOUT_DISABLED');
    await settingsService.update({ cashout_enabled: 1 });
  });
});
