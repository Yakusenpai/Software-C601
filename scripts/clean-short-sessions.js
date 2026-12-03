// Skrip pembersih sesi uji coba (< 60 detik) dari kost.db
// Jalankan manual: node scripts/clean-short-sessions.js
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dbPath = path.resolve(__dirname, '..', process.env.DB_FILE || 'kost.db');
if (!fs.existsSync(dbPath)) {
  console.error('File database tidak ditemukan:', dbPath);
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
const bakPath = dbPath + '.bak';
if (!fs.existsSync(bakPath)) {
  fs.copyFileSync(dbPath, bakPath);
  console.log('Backup dibuat:', bakPath);
}

const before = db.prepare('SELECT COUNT(*) c FROM sessions').get().c;
const del = db.prepare('DELETE FROM sessions WHERE t_out IS NOT NULL AND (t_out - t_in) < 60000').run();
const after = db.prepare('SELECT COUNT(*) c FROM sessions').get().c;

console.log(`Sesi sebelum: ${before} | Dihapus (<60 dtk): ${del.changes} | Sesi tersisa: ${after}`);
