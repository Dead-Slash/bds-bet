const { query, withTransaction } = require('../config/db');
const { resolveSelection } = require('./oddsEngine');
const walletService = require('./walletService');
const realtime = require('../realtime');
const { round2 } = require('../utils/money');

/**
 * Règle un match terminé (ou annulé/reporté => sélections annulées, cote 1.00),
 * puis évalue tous les tickets concernés.
 */
async function settleMatch(matchId) {
  const betIds = await withTransaction(async (conn) => {
    const [[m]] = await conn.query('SELECT * FROM matches WHERE id = ? FOR UPDATE', [matchId]);
    if (!m || m.settled) return [];
    const isVoid = m.status === 'cancelled' || m.status === 'postponed';
    if (!isVoid && m.status !== 'finished') return [];

    const [odds] = await conn.query(
      `SELECT o.id, o.selection, mk.type, mk.line FROM odds o JOIN markets mk ON mk.id = o.market_id WHERE mk.match_id = ?`,
      [matchId]
    );
    for (const o of odds) {
      const result = isVoid
        ? 'void'
        : resolveSelection(o.type, o.line, o.selection, m.home_score, m.away_score) ? 'won' : 'lost';
      await conn.query('UPDATE odds SET result = ? WHERE id = ?', [result, o.id]);
    }
    await conn.query("UPDATE markets SET status = 'settled' WHERE match_id = ?", [matchId]);
    await conn.query(
      `UPDATE bet_selections bs JOIN odds o ON o.id = bs.odd_id SET bs.status = o.result
       WHERE bs.match_id = ? AND bs.status = 'pending'`,
      [matchId]
    );
    await conn.query('UPDATE matches SET settled = 1 WHERE id = ?', [matchId]);
    const [bets] = await conn.query(
      `SELECT DISTINCT b.id FROM bets b JOIN bet_selections bs ON bs.bet_id = b.id
       WHERE bs.match_id = ? AND b.status = 'pending'`,
      [matchId]
    );
    return bets.map((b) => b.id);
  });

  for (const id of betIds) await evaluateBet(id);
  return betIds.length;
}

/** Évalue un ticket : perdu dès qu'une sélection est perdue ; gagné quand toutes sont gagnées/annulées */
async function evaluateBet(betId) {
  const settled = await withTransaction(async (conn) => {
    const [[bet]] = await conn.query('SELECT * FROM bets WHERE id = ? FOR UPDATE', [betId]);
    if (!bet || bet.status !== 'pending') return null;
    const [sels] = await conn.query('SELECT status, odds_at_placement FROM bet_selections WHERE bet_id = ?', [betId]);

    let status;
    let payout = 0;
    if (sels.some((s) => s.status === 'lost')) status = 'lost';
    else if (sels.some((s) => s.status === 'pending')) return null;
    else if (sels.every((s) => s.status === 'void')) {
      status = 'refunded';
      payout = bet.stake;
    } else {
      status = 'won';
      // Combiné du jour : le boost s'applique au produit des cotes gagnantes
      const boost = bet.boost_pct ? 1 + Number(bet.boost_pct) / 100 : 1;
      const odds = sels.reduce((acc, s) => acc * (s.status === 'won' ? Number(s.odds_at_placement) : 1), 1) * boost;
      payout = Math.min(round2(bet.stake * odds), bet.potential_win);
    }

    await conn.query('UPDATE bets SET status = ?, payout = ?, settled_at = UTC_TIMESTAMP() WHERE id = ?', [
      status, payout, betId,
    ]);
    let balance = null;
    if (payout > 0) {
      balance = await walletService.creditInTx(
        conn, bet.player_id, payout, status === 'refunded' ? 'refund' : 'win', betId, `Ticket ${bet.code}`
      );
    }
    return { id: bet.id, code: bet.code, playerId: bet.player_id, status, payout, balance };
  });

  if (settled) {
    realtime.emitBetSettled(settled.playerId, settled);
    if (settled.balance !== null) realtime.emitBalance(settled.playerId, settled.balance);
  }
  return settled;
}

// Règle tous les matchs terminés non encore réglés (rattrapage)
async function settlePending() {
  const rows = await query(
    "SELECT id FROM matches WHERE settled = 0 AND status IN ('finished','cancelled','postponed')"
  );
  let n = 0;
  for (const r of rows) n += await settleMatch(r.id);
  return n;
}

/** Annulation manuelle d'un ticket en attente par le superadmin (remboursement) */
async function cancelBet(betId) {
  const res = await withTransaction(async (conn) => {
    const [[bet]] = await conn.query('SELECT * FROM bets WHERE id = ? FOR UPDATE', [betId]);
    if (!bet || bet.status !== 'pending') return null;
    await conn.query("UPDATE bets SET status = 'refunded', payout = stake, settled_at = UTC_TIMESTAMP() WHERE id = ?", [betId]);
    await conn.query("UPDATE bet_selections SET status = 'void' WHERE bet_id = ? AND status = 'pending'", [betId]);
    const balance = await walletService.creditInTx(conn, bet.player_id, bet.stake, 'refund', betId, `Annulation ${bet.code}`);
    return { id: bet.id, code: bet.code, playerId: bet.player_id, status: 'refunded', payout: bet.stake, balance };
  });
  if (res) {
    realtime.emitBetSettled(res.playerId, res);
    realtime.emitBalance(res.playerId, res.balance);
  }
  return res;
}

module.exports = { settleMatch, evaluateBet, settlePending, cancelBet };
