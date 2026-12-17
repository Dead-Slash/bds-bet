const { query } = require('../config/db');

async function log(actorId, action, payload, ip) {
  try {
    await query('INSERT INTO audit_logs (actor_id, action, payload, ip) VALUES (?, ?, ?, ?)', [
      actorId || null,
      action,
      payload ? JSON.stringify(payload) : null,
      ip || null,
    ]);
  } catch (err) {
    console.error('audit log failed', err.message);
  }
}

module.exports = { log };
