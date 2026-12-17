// Crée/réinitialise la base : exécute database/schema.sql puis database/seed.sql
// Usage : npm run seed   (ATTENTION : supprime toutes les données existantes)
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../config/env');
const { seedDemoGames } = require('../data/demoCatalog');

async function main() {
  const conn = await mysql.createConnection({
    host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password, multipleStatements: true,
  });
  const dir = path.join(__dirname, '..', '..', '..', 'database');
  const dbName = env.db.database;
  for (const file of ['schema.sql', 'seed.sql']) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\bbdsbet\b/g, dbName);
    await conn.query(sql);
    console.log(`✔ ${file} (${dbName})`);
  }
  const n = await seedDemoGames(async (sql, params) => (await conn.query(sql, params))[0]);
  console.log(`✔ jeux casino démo (${n})`);
  await conn.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
