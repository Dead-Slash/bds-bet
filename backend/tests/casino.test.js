// Tests d'intégration casino : catalogue, lancement, callbacks seamless wallet (signature, idempotence,
// remboursement, limites) et parties complètes via le fournisseur démo.
process.env.DB_NAME = 'bdsbet_test';
process.env.FIXTURE_PROVIDER = 'mock';
process.env.NODE_ENV = 'test';
process.env.CASINO_DEMO_SECRET = 'test_secret';

const { execSync } = require('child_process');
const path = require('path');
const request = require('supertest');

execSync('node src/scripts/seed.js', { cwd: path.join(__dirname, '..'), env: process.env, stdio: 'ignore' });

const app = require('../src/app');
const { pool, query } = require('../src/config/db');
const { sign } = require('../src/providers/casino/demo');

const api = () => request(app);
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const balanceOf = async (id) => (await query('SELECT balance FROM users WHERE id = ?', [id]))[0].balance;

async function login(username, password, portal) {
  const res = await api().post('/api/auth/login').send({ username, password, portal });
  expect(res.status).toBe(200);
  return res.body.accessToken;
}

// Callback signé comme le ferait le fournisseur
function callback(action, body, secretBody) {
  const raw = JSON.stringify(body);
  return api()
    .post(`/api/casino-cb/demo/${action}`)
    .set('Content-Type', 'application/json')
    .set('X-Demo-Signature', sign(secretBody === undefined ? raw : secretBody))
    .send(raw);
}

let sa, adminToken, player, playerToken, slotGame, token;

beforeAll(async () => {
  sa = await login('superadmin', 'superadmin123', 'staff');
  await api().post('/api/users').set(auth(sa)).send({ username: 'cadmin', password: 'admin123', role: 'admin', initial_balance: 1000 });
  adminToken = await login('cadmin', 'admin123', 'staff');
  player = (await api().post('/api/users').set(auth(adminToken)).send({ username: 'cplayer', password: 'player123', initial_balance: 0 })).body;
  await api().post(`/api/users/${player.id}/deposit`).set(auth(adminToken)).send({ amount: 100 });
  playerToken = await login('cplayer', 'player123', 'player');
});

afterAll(async () => {
  await pool.end();
});

describe('catalogue', () => {
  test('liste publique des jeux et éditeurs', async () => {
    const res = await api().get('/api/public/casino/games?category=slots');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(10);
    expect(res.body.every((g) => g.category === 'slots')).toBe(true);
    slotGame = res.body.find((g) => g.external_id === 'golden-pharaoh');

    const top = await api().get('/api/public/casino/games?category=top');
    expect(top.body.every((g) => g.is_top === 1 && !['live', 'virtual'].includes(g.category))).toBe(true);

    const studios = await api().get('/api/public/casino/studios?category=live');
    expect(studios.body.map((s) => s.studio)).toEqual(['BDS Live']);
  });

  test('un jeu désactivé disparaît du lobby et ne peut plus être lancé', async () => {
    const res = await api().patch(`/api/superadmin/casino/games/${slotGame.id}`).set(auth(sa)).send({ enabled: false });
    expect(res.status).toBe(200);
    const list = await api().get('/api/public/casino/games?category=slots');
    expect(list.body.find((g) => g.id === slotGame.id)).toBeUndefined();
    const launch = await api().post(`/api/casino/launch/${slotGame.id}`).set(auth(playerToken)).send({});
    expect(launch.status).toBe(404);
    await api().patch(`/api/superadmin/casino/games/${slotGame.id}`).set(auth(sa)).send({ enabled: true });
  });
});

describe('lancement', () => {
  test('réservé aux joueurs connectés', async () => {
    expect((await api().post(`/api/casino/launch/${slotGame.id}`).send({})).status).toBe(401);
    expect((await api().post(`/api/casino/launch/${slotGame.id}`).set(auth(adminToken)).send({})).status).toBe(403);
  });

  test("le joueur reçoit l'URL du jeu avec un jeton de session", async () => {
    const res = await api().post(`/api/casino/launch/${slotGame.id}`).set(auth(playerToken)).send({ lang: 'en' });
    expect(res.status).toBe(200);
    const url = new URL(res.body.url);
    expect(url.pathname).toBe('/demo-games/');
    expect(url.searchParams.get('game')).toBe('golden-pharaoh');
    expect(url.searchParams.get('lang')).toBe('en');
    token = url.searchParams.get('token');
    expect(token).toMatch(/^[a-f0-9]{48}$/);
  });

  test("la page du jeu peut s'afficher en iframe depuis le site joueur", async () => {
    const res = await api().get('/demo-games/');
    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['content-security-policy']).toContain('frame-ancestors');
  });
});

describe('callbacks seamless wallet', () => {
  test('signature invalide refusée', async () => {
    const res = await callback('balance', { token }, '{"forged":true}');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('BAD_SIGNATURE');
  });

  test('jeton inconnu refusé', async () => {
    const res = await callback('balance', { token: 'x'.repeat(48) });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SESSION');
  });

  test('authenticate et balance', async () => {
    const a = await callback('authenticate', { token });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ username: 'cplayer', balance: 100, gameId: 'golden-pharaoh' });
    const b = await callback('balance', { token });
    expect(b.body.balance).toBe(100);
  });

  test('mise puis gain : solde, round et transactions', async () => {
    const bet = await callback('bet', { token, txId: 'T1', roundId: 'R1', amount: 10 });
    expect(bet.status).toBe(200);
    expect(bet.body.balance).toBe(90);
    const win = await callback('win', { token, txId: 'T1w', roundId: 'R1', amount: 25.5 });
    expect(win.body.balance).toBe(115.5);
    expect(await balanceOf(player.id)).toBe(115.5);

    const [round] = await query("SELECT * FROM casino_rounds WHERE round_id = 'R1'");
    expect(round).toMatchObject({ total_bet: 10, total_win: 25.5, status: 'closed', user_id: player.id });
    const txs = await query('SELECT type, amount FROM transactions WHERE ref_casino_round_id = ? ORDER BY id', [round.id]);
    expect(txs).toEqual([{ type: 'casino_bet', amount: 10 }, { type: 'casino_win', amount: 25.5 }]);
  });

  test('un tx_id rejoué ne débite pas deux fois', async () => {
    const again = await callback('bet', { token, txId: 'T1', roundId: 'R1', amount: 10 });
    expect(again.status).toBe(200);
    expect(again.body.balance).toBe(90); // réponse d'origine
    expect(await balanceOf(player.id)).toBe(115.5);
    const [{ n }] = await query("SELECT COUNT(*) AS n FROM casino_tx WHERE provider_tx_id = 'T1'");
    expect(n).toBe(1);
  });

  test('une mise sur un round clôturé est refusée', async () => {
    const res = await callback('bet', { token, txId: 'T1b', roundId: 'R1', amount: 1 });
    expect(res.status).toBe(409);
    expect(await balanceOf(player.id)).toBe(115.5);
  });

  test('solde insuffisant refusé', async () => {
    const res = await callback('bet', { token, txId: 'T2', roundId: 'R2', amount: 1000 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INSUFFICIENT_BALANCE');
    expect(await balanceOf(player.id)).toBe(115.5);
  });

  test('mise supérieure à la limite du joueur refusée', async () => {
    await api().put(`/api/superadmin/players/${player.id}/limits`).set(auth(sa)).send({ max_stake: 5 });
    const res = await callback('bet', { token, txId: 'T3', roundId: 'R3', amount: 6 });
    expect(res.body.error.code).toBe('STAKE_TOO_HIGH');
    await api().put(`/api/superadmin/players/${player.id}/limits`).set(auth(sa)).send({ max_stake: null });
  });

  test('un remboursement annule la mise (une seule fois)', async () => {
    await callback('bet', { token, txId: 'T4', roundId: 'R4', amount: 15.5 });
    expect(await balanceOf(player.id)).toBe(100);
    const r1 = await callback('refund', { token, txId: 'T4r', refTxId: 'T4' });
    expect(r1.body.balance).toBe(115.5);
    const r2 = await callback('refund', { token, txId: 'T4r2', refTxId: 'T4' });
    expect(r2.body.balance).toBe(115.5);
    const [round] = await query("SELECT status, total_bet FROM casino_rounds WHERE round_id = 'R4'");
    expect(round).toEqual({ status: 'refunded', total_bet: 0 });
    const unknown = await callback('refund', { token, txId: 'T5r', refTxId: 'NOPE' });
    expect(unknown.status).toBe(200);
    expect(unknown.body.balance).toBe(115.5);
  });

  test('un joueur bloqué ne peut plus miser', async () => {
    await api().patch(`/api/users/${player.id}`).set(auth(adminToken)).send({ status: 'blocked' });
    const res = await callback('bet', { token, txId: 'T6', roundId: 'R6', amount: 1 });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    await api().patch(`/api/users/${player.id}`).set(auth(adminToken)).send({ status: 'active' });
  });

  test('session expirée : plus de mise', async () => {
    await query("UPDATE casino_sessions SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE token = ?", [token]);
    const res = await callback('bet', { token, txId: 'T7', roundId: 'R7', amount: 1 });
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
  });
});

describe('parties via le fournisseur démo', () => {
  const launch = async (externalId) => {
    const [g] = await query("SELECT id FROM casino_games WHERE provider = 'demo' AND external_id = ?", [externalId]);
    const res = await api().post(`/api/casino/launch/${g.id}`).set(auth(playerToken)).send({});
    return new URL(res.body.url).searchParams.get('token');
  };
  const play = (tk, game, action, params) => api().post('/api/demo-provider/play').send({ token: tk, game, action, params });

  test('init renvoie le jeu, le solde et la configuration', async () => {
    const tk = await launch('golden-pharaoh');
    const res = await api().get(`/api/demo-provider/init?token=${tk}&game=golden-pharaoh`);
    expect(res.status).toBe(200);
    expect(res.body.game.engine).toBe('slot');
    expect(res.body.player.balance).toBe(115.5);
    const mismatch = await api().get(`/api/demo-provider/init?token=${tk}&game=keno`);
    expect(mismatch.body.error.code).toBe('GAME_MISMATCH');
  });

  test('machine à sous : chaque tour débite la mise et crédite le gain', async () => {
    const tk = await launch('golden-pharaoh');
    let expected = await balanceOf(player.id);
    for (let i = 0; i < 20; i++) {
      const res = await play(tk, 'golden-pharaoh', 'play', { amount: 1 });
      expect(res.status).toBe(200);
      expected = Math.round((expected - 1 + res.body.win) * 100) / 100;
      expect(res.body.balance).toBe(expected);
    }
    expect(await balanceOf(player.id)).toBe(expected);
  });

  test('roulette, baccarat, dice, keno et virtuels', async () => {
    const cases = [
      ['live-roulette', { bets: [{ t: 'red', a: 1 }, { t: 'n', v: 17, a: 0.5 }] }, 1.5],
      ['baccarat-gold', { banker: 1, tie: 0.5 }, 1.5],
      ['dice', { amount: 1, target: 50, dir: 'under' }, 1],
      ['keno', { amount: 1, picks: [1, 5, 9] }, 1],
    ];
    for (const [game, params, stake] of cases) {
      const tk = await launch(game);
      const before = await balanceOf(player.id);
      const res = await play(tk, game, 'play', params);
      expect(res.status).toBe(200);
      expect(res.body.balance).toBe(Math.round((before - stake + res.body.win) * 100) / 100);
    }

    const tk = await launch('virtual-football');
    const program = (await api().get(`/api/demo-provider/program?token=${tk}&game=virtual-football`)).body;
    const res = await play(tk, 'virtual-football', 'play', { key: program.key, match: 0, pick: 'X', amount: 1 });
    expect(res.status).toBe(200);
    expect(res.body.result.score).toHaveLength(2);
    const old = await play(tk, 'virtual-football', 'play', { key: program.key - 5, match: 0, pick: 'X', amount: 1 });
    expect(old.body.error.code).toBe('ROUND_EXPIRED');
  });

  test('vidéo poker en deux temps : la main en cours est reprise, pas redébitée', async () => {
    const tk = await launch('jacks-or-better');
    const before = await balanceOf(player.id);
    const deal = await play(tk, 'jacks-or-better', 'deal', { amount: 2 });
    expect(deal.body.result.hand).toHaveLength(5);
    expect(deal.body.balance).toBe(before - 2);
    const again = await play(tk, 'jacks-or-better', 'deal', { amount: 2 });
    expect(again.body.resumed).toBe(true);
    expect(again.body.result.hand).toEqual(deal.body.result.hand);
    const draw = await play(tk, 'jacks-or-better', 'draw', { holds: [true, true, false, false, false] });
    expect(draw.status).toBe(200);
    expect(draw.body.result.hand.slice(0, 2)).toEqual(deal.body.result.hand.slice(0, 2));
    expect(draw.body.balance).toBe(Math.round((before - 2 + draw.body.win) * 100) / 100);
    expect((await play(tk, 'jacks-or-better', 'draw', { holds: [false, false, false, false, false] })).body.error.code).toBe('NO_OPEN_HAND');
  });

  test('mise refusée (solde insuffisant) : rien n\'est débité', async () => {
    const tk = await launch('dice');
    const before = await balanceOf(player.id);
    const res = await play(tk, 'dice', 'play', { amount: 4000, target: 50, dir: 'under' }); // < max_stake global (5000)
    expect(res.body.error.code).toBe('INSUFFICIENT_BALANCE');
    expect(await balanceOf(player.id)).toBe(before);
  });
});

describe('superadmin et historique', () => {
  test('rounds casino avec totaux et GGR', async () => {
    const res = await api().get('/api/superadmin/casino/rounds').set(auth(sa));
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(20);
    expect(res.body.ggr).toBeCloseTo(res.body.total_bet - res.body.total_win, 2);
    expect(res.body.items[0]).toHaveProperty('game_name');
    expect((await api().get('/api/superadmin/casino/rounds').set(auth(adminToken))).status).toBe(403);
  });

  test("les mouvements casino apparaissent dans l'historique du joueur avec le nom du jeu", async () => {
    const res = await api().get('/api/transactions?type=casino_win&limit=5').set(auth(playerToken));
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items[0].casino_game).toBeTruthy();
  });
});
