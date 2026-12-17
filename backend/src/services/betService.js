const crypto = require('crypto');
const { query, withTransaction } = require('../config/db');
const { badRequest, notFound, forbidden } = require('../utils/errors');
const { round2 } = require('../utils/money');
const settingsService = require('./settingsService');
const walletService = require('./walletService');
const promotionService = require('./promotionService');
const realtime = require('../realtime');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const firstDefined = (...vals) => vals.find((v) => v !== null && v !== undefined);

/**
 * Limites effectives d'un joueur : limite individuelle (superadmin) > limite du groupe (admin) > limite globale
 */
async function getLimits(player) {
  const g = await settingsService.getAll();
  const [pl] = await query('SELECT * FROM player_limits WHERE player_id = ?', [player.id]);
  const [grp] = await query('SELECT * FROM admin_settings WHERE admin_id = ?', [player.parent_id]);
  return {
    minStake: Number(firstDefined(pl && pl.min_stake, grp && grp.min_stake, g.min_stake)),
    maxStake: Number(firstDefined(pl && pl.max_stake, grp && grp.max_stake, g.max_stake)),
    maxWin: Number(firstDefined(pl && pl.max_win, grp && grp.max_win_group, g.max_win)),
    maxSelections: g.max_selections,
    minOdds: g.min_odds,
    liveDelay: g.live_bet_delay,
    currency: g.currency,
  };
}

const isLiveStatus = (status) => status === 'live' || status === 'halftime';

// Une cote est jouable si le match est ouvert aux paris, le marché ouvert et le match en cours ou à venir
function isOpen(r) {
  const prematch = r.match_status === 'scheduled' && new Date(r.start_time).getTime() > Date.now();
  return Boolean(r.betting_open) && r.market_status === 'open' && (isLiveStatus(r.match_status) || prematch);
}

// Charge et valide les sélections : marché ouvert, match ouvert aux paris
async function loadSelections(oddIds) {
  const rows = await query(
    `SELECT o.id AS odd_id, o.selection, o.value, mk.id AS market_id, mk.type, mk.line, mk.status AS market_status,
            m.id AS match_id, m.status AS match_status, m.start_time, m.betting_open
     FROM odds o JOIN markets mk ON mk.id = o.market_id JOIN matches m ON m.id = mk.match_id
     WHERE o.id IN (?)`,
    [oddIds]
  );
  const map = new Map(rows.map((r) => [r.odd_id, r]));
  return oddIds.map((id) => {
    const r = map.get(id);
    if (!r) throw notFound('ODD_NOT_FOUND');
    if (!isOpen(r)) throw badRequest('MARKET_CLOSED', 'Marché fermé', { oddId: id });
    return { ...r, value: Number(r.value), live: isLiveStatus(r.match_status) };
  });
}

function checkOddsChanges(selections, requested, acceptChanges) {
  const changes = [];
  for (const s of selections) {
    const req = requested.get(s.odd_id);
    if (req !== undefined && Math.abs(req - s.value) > 0.001 && (!acceptChanges || s.value < req)) {
      changes.push({ oddId: s.odd_id, old: req, value: s.value });
    }
  }
  // Une hausse de cote est acceptée si acceptChanges, une baisse est toujours signalée
  if (changes.length) throw badRequest('ODDS_CHANGED', 'Les cotes ont changé', changes);
}

/**
 * Place un pari simple (1 sélection) ou combiné (plusieurs sélections de matchs différents).
 * @param player utilisateur authentifié (role player)
 * @param body { stake, selections: [{ oddId, odds }], acceptOddsChange }
 */
async function placeBet(player, { stake, selections: input, acceptOddsChange = false, promotionId = null }) {
  stake = round2(stake);
  const limits = await getLimits(player);
  if (!input.length) throw badRequest('NO_SELECTION');
  if (input.length > limits.maxSelections) throw badRequest('TOO_MANY_SELECTIONS', null, { max: limits.maxSelections });
  if (stake < limits.minStake) throw badRequest('STAKE_TOO_LOW', null, { min: limits.minStake });
  if (stake > limits.maxStake) throw badRequest('STAKE_TOO_HIGH', null, { max: limits.maxStake });

  const oddIds = input.map((s) => s.oddId);
  if (new Set(oddIds).size !== oddIds.length) throw badRequest('DUPLICATE_SELECTION');
  const requested = new Map(input.map((s) => [s.oddId, s.odds]));
  // Combiné du jour : sélections imposées, cote totale boostée
  const boostPct = promotionId ? await promotionService.boostFor(promotionId, oddIds, stake) : null;

  let selections = await loadSelections(oddIds);
  const matchIds = selections.map((s) => s.match_id);
  if (new Set(matchIds).size !== matchIds.length) {
    throw badRequest('SAME_MATCH_COMBO', 'Une seule sélection par match dans un combiné');
  }
  checkOddsChanges(selections, requested, acceptOddsChange);

  // Délai d'acceptation pour les paris live, puis revalidation (évite les paris sur un but déjà marqué)
  const isLive = selections.some((s) => s.live);
  if (isLive && limits.liveDelay > 0) {
    await sleep(limits.liveDelay * 1000);
    selections = await loadSelections(oddIds);
    checkOddsChanges(selections, requested, acceptOddsChange);
  }

  for (const s of selections) {
    if (s.value < limits.minOdds) throw badRequest('ODDS_TOO_LOW', null, { min: limits.minOdds });
  }
  const boostFactor = boostPct ? 1 + boostPct / 100 : 1;
  const totalOdds = Math.round(selections.reduce((acc, s) => acc * s.value, 1) * boostFactor * 100) / 100;
  const potentialWin = round2(stake * totalOdds);
  if (potentialWin > limits.maxWin) {
    throw badRequest('MAX_WIN_EXCEEDED', 'Gain maximum dépassé', { maxWin: limits.maxWin, maxStake: round2(limits.maxWin / totalOdds) });
  }

  const bet = await withTransaction(async (conn) => {
    const code = crypto.randomBytes(5).toString('hex').toUpperCase();
    const [res] = await conn.query('INSERT INTO bets SET ?', [{
      code, player_id: player.id, admin_id: player.parent_id, type: selections.length > 1 ? 'combo' : 'single',
      stake, total_odds: totalOdds, potential_win: potentialWin, is_live: isLive ? 1 : 0,
      promotion_id: boostPct ? promotionId : null, boost_pct: boostPct,
    }]);
    const betId = res.insertId;
    for (const s of selections) {
      await conn.query('INSERT INTO bet_selections SET ?', [{
        bet_id: betId, match_id: s.match_id, market_id: s.market_id, odd_id: s.odd_id,
        selection: s.selection, odds_at_placement: s.value,
      }]);
    }
    const balance = await walletService.debitInTx(conn, player.id, stake, 'bet', betId);
    return { id: betId, code, balance };
  });

  realtime.emitBalance(player.id, bet.balance);
  return getBet(bet.id);
}

async function getBet(id, actor) {
  const [bet] = await query(
    `SELECT b.*, p.username AS player_username, a.username AS admin_username
     FROM bets b JOIN users p ON p.id = b.player_id JOIN users a ON a.id = b.admin_id WHERE b.id = ?`,
    [id]
  );
  if (!bet) throw notFound('BET_NOT_FOUND');
  if (actor) {
    if (actor.role === 'player' && bet.player_id !== actor.id) throw forbidden();
    if (actor.role === 'admin' && bet.admin_id !== actor.id) throw forbidden();
  }
  bet.selections = await query(
    `SELECT bs.*, mk.type AS market_type, mk.line AS market_line, m.start_time, m.status AS match_status,
            m.home_score, m.away_score, ht.name AS home_name, at.name AS away_name, l.name AS league_name
     FROM bet_selections bs
     JOIN markets mk ON mk.id = bs.market_id
     JOIN matches m ON m.id = bs.match_id
     JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id
     JOIN leagues l ON l.id = m.league_id
     WHERE bs.bet_id = ? ORDER BY bs.id`,
    [id]
  );
  if (actor && actor.role === 'player') await attachCashout([bet]);
  return bet;
}

/** Liste des tickets filtrée selon le rôle de l'acteur */
async function listBets(actor, { status, playerId, adminId, from, to, code, page = 1, limit = 20 }) {
  const where = [];
  const params = [];
  if (actor.role === 'player') { where.push('b.player_id = ?'); params.push(actor.id); }
  else if (actor.role === 'admin') { where.push('b.admin_id = ?'); params.push(actor.id); }
  else if (adminId) { where.push('b.admin_id = ?'); params.push(adminId); }
  if (playerId && actor.role !== 'player') { where.push('b.player_id = ?'); params.push(playerId); }
  if (status) { where.push('b.status = ?'); params.push(status); }
  if (from) { where.push('b.placed_at >= ?'); params.push(from); }
  if (to) { where.push('b.placed_at < ? + INTERVAL 1 DAY'); params.push(to); }
  if (code) { where.push('b.code LIKE ?'); params.push(`%${code}%`); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const items = await query(
    `SELECT b.*, p.username AS player_username, a.username AS admin_username,
       (SELECT COUNT(*) FROM bet_selections bs WHERE bs.bet_id = b.id) AS selections_count
     FROM bets b JOIN users p ON p.id = b.player_id JOIN users a ON a.id = b.admin_id
     ${whereSql} ORDER BY b.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit]
  );
  const [agg] = await query(
    `SELECT COUNT(*) AS total, COALESCE(SUM(b.stake),0) AS total_stake, COALESCE(SUM(b.payout),0) AS total_payout
     FROM bets b ${whereSql}`,
    params
  );
  // Sélections des tickets de la page (pour affichage détaillé)
  if (items.length) {
    const sels = await query(
      `SELECT bs.bet_id, bs.selection, bs.odds_at_placement, bs.status, mk.type AS market_type, mk.line AS market_line,
              ht.name AS home_name, at.name AS away_name, m.home_score, m.away_score, m.status AS match_status, m.start_time
       FROM bet_selections bs JOIN markets mk ON mk.id = bs.market_id JOIN matches m ON m.id = bs.match_id
       JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id
       WHERE bs.bet_id IN (?) ORDER BY bs.id`,
      [items.map((b) => b.id)]
    );
    for (const b of items) b.selections = sels.filter((s) => s.bet_id === b.id);
    if (actor.role === 'player') await attachCashout(items);
  }
  return { items, total: agg.total, totalStake: agg.total_stake, totalPayout: agg.total_payout, page, limit };
}

// ---------------------------------------------------------------- Cash-out

// Sélections des tickets avec la cote actuelle de chaque sélection (q = query du pool ou d'une transaction)
async function cashoutSelections(q, betIds) {
  return q(
    `SELECT bs.bet_id, bs.status, bs.odds_at_placement, o.value AS current_odds, mk.status AS market_status,
            m.status AS match_status, m.start_time, m.betting_open
     FROM bet_selections bs JOIN odds o ON o.id = bs.odd_id JOIN markets mk ON mk.id = bs.market_id
     JOIN matches m ON m.id = bs.match_id WHERE bs.bet_id IN (?)`,
    [betIds]
  );
}

// Cash-out réservé aux tickets dont au moins un match en attente est en cours de jeu
const hasLiveSelection = (sels) => sels.some((s) => s.status === 'pending' && isLiveStatus(s.match_status));

/**
 * Valeur de cash-out d'un ticket en cours :
 *   mise × cote au placement (sélections non annulées, boost inclus) ÷ cotes actuelles des sélections en cours × (1 − retenue %)
 * Les sélections déjà gagnées comptent pour une cote actuelle de 1.
 * null si indisponible : ticket réglé, sélection perdue, marché suspendu/fermé, ou toutes les sélections déjà réglées.
 */
function cashoutValue(bet, sels, marginPct) {
  if (bet.status !== 'pending') return null;
  let placed = bet.boost_pct ? 1 + Number(bet.boost_pct) / 100 : 1;
  let current = 1;
  let open = 0;
  for (const s of sels) {
    if (s.status === 'lost') return null;
    if (s.status === 'void') continue;
    placed *= Number(s.odds_at_placement);
    if (s.status === 'won') continue;
    if (!isOpen(s)) return null;
    current *= Number(s.current_odds);
    open += 1;
  }
  if (!open) return null;
  const value = round2(Number(bet.stake) * (placed / current) * (1 - marginPct / 100));
  return value > 0 ? Math.min(value, Number(bet.potential_win)) : null;
}

/**
 * Ajoute `cashout` aux tickets en cours dont un match est en direct : montant, ou null si suspendu.
 * Absent si le cash-out est désactivé ou si aucun match du ticket n'est en cours.
 */
async function attachCashout(bets) {
  const g = await settingsService.getAll();
  const pending = bets.filter((b) => b.status === 'pending');
  if (!g.cashout_enabled || !pending.length) return bets;
  const sels = await cashoutSelections(query, pending.map((b) => b.id));
  for (const b of pending) {
    const own = sels.filter((s) => s.bet_id === b.id);
    if (hasLiveSelection(own)) b.cashout = cashoutValue(b, own, g.cashout_margin_pct || 0);
  }
  return bets;
}

/**
 * Encaisse un ticket en cours à sa valeur de cash-out actuelle.
 * @param expected montant affiché au joueur : refus (CASHOUT_CHANGED) si la valeur actuelle est plus basse
 */
async function cashOut(player, betId, expected) {
  const g = await settingsService.getAll();
  if (!g.cashout_enabled) throw badRequest('CASHOUT_DISABLED', 'Cash-out désactivé');
  const marginPct = g.cashout_margin_pct || 0;

  // q = query du pool (vérification préalable) ou de la transaction (ticket verrouillé)
  const quote = async (q, lock) => {
    const [bet] = await q(`SELECT * FROM bets WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [betId]);
    if (!bet) throw notFound('BET_NOT_FOUND');
    if (bet.player_id !== player.id) throw forbidden();
    const sels = await cashoutSelections(q, [betId]);
    if (bet.status === 'pending' && !hasLiveSelection(sels)) {
      throw badRequest('CASHOUT_NOT_LIVE', 'Cash-out disponible seulement pendant le match');
    }
    const value = cashoutValue(bet, sels, marginPct);
    if (value === null) throw badRequest('CASHOUT_UNAVAILABLE', 'Cash-out indisponible');
    if (expected !== undefined && value < expected - 0.001) {
      throw badRequest('CASHOUT_CHANGED', 'Le montant du cash-out a changé', { value });
    }
    return { bet, value };
  };

  // Même délai que les paris live, puis revalidation (évite d'encaisser sur un but déjà marqué)
  await quote(query, false);
  if (g.live_bet_delay > 0) await sleep(g.live_bet_delay * 1000);

  const res = await withTransaction(async (conn) => {
    const { bet, value } = await quote(async (sql, params) => (await conn.query(sql, params))[0], true);
    await conn.query("UPDATE bets SET status = 'cashed_out', payout = ?, settled_at = UTC_TIMESTAMP() WHERE id = ?", [value, bet.id]);
    const balance = await walletService.creditInTx(conn, bet.player_id, value, 'cashout', bet.id, `Cash-out ${bet.code}`);
    return { id: bet.id, code: bet.code, playerId: bet.player_id, status: 'cashed_out', payout: value, balance };
  });

  realtime.emitBetSettled(res.playerId, res);
  realtime.emitBalance(res.playerId, res.balance);
  return res;
}

module.exports = { placeBet, getBet, listBets, getLimits, cashOut, cashoutValue };
