/**
 * Helper child process worker for crash-durability testing (C2.3)
 *
 * Spawns an encrypted database connection in WAL mode, writes rapid transactions,
 * and expects to be killed abruptly via SIGKILL mid-write.
 */

const crypto = require('crypto');
const { EncryptedDatabase } = require('./encrypted-database');

const dbPath = process.argv[2];
const keyHex = process.argv[3];

if (!dbPath || !keyHex) {
  process.exit(1);
}

const keyManager = {
  getOrCreateKey: () => keyHex,
};

const encDb = new EncryptedDatabase(dbPath, keyManager);
encDb.open();
const db = encDb.getRawDb();
db.pragma('busy_timeout = 5000');

// Signal ready to parent process
console.log('READY');

let counter = 0;
while (true) {
  const id = `crash-${counter}-${crypto.randomUUID()}`;
  try {
    db.prepare('BEGIN IMMEDIATE').run();
    db.prepare(`
      INSERT INTO queue_diagnostics (id, component, level, message, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, 'crash-test', 'INFO', `payload-${counter}`, new Date().toISOString());
    db.prepare('COMMIT').run();
    console.log(`ACK:${id}`);
    counter++;
  } catch (err) {
    if (err.code === 'SQLITE_BUSY') {
      try { db.prepare('ROLLBACK').run(); } catch { /* ignore rollback error */ }
      const end = Date.now() + 5;
      while (Date.now() < end) { /* spin */ }
    } else {
      throw err;
    }
  }
}
