const mysql = require('mysql2/promise');
const env = require('./env');

const pool = mysql.createPool({
  ...env.db,
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true,
  dateStrings: false,
  timezone: 'Z',
});

// Toutes les dates sont en UTC (CURRENT_TIMESTAMP inclus)
pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));

async function query(sql, params) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

// Exécute fn(conn) dans une transaction SQL ; rollback automatique en cas d'erreur.
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, query, withTransaction };
