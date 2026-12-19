const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  // Retry while the database container is still starting
  for (let i = 0; i < 20; i++) {
    try { await pool.query(sql); return; }
    catch (e) {
      if (i === 19) throw e;
      console.log('Waiting for database…', e.code || e.message);
      await new Promise(r => setTimeout(r, 1500));
    }
  }
}

const q = (text, params) => pool.query(text, params);

module.exports = { pool, q, migrate };
