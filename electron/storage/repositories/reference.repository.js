/**
 * BCAMS Desktop — Scoped Reference Data Repository (C2.3)
 *
 * Manages cached offline reference data (students, courses, lecturers),
 * sync cursors, and tombstones in the encrypted database.
 */

/**
 * Saves an array of reference items into a scoped collection within a transaction.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} collectionName
 * @param {Array<{ id: string, version?: number, [key: string]: any }>} items
 */
function saveReferenceItems(db, collectionName, items) {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(collection_name, item_id) DO UPDATE SET
      data = excluded.data,
      version = excluded.version,
      updated_at = excluded.updated_at
  `);

  const tx = db.transaction((itemList) => {
    for (const item of itemList) {
      const id = item.id;
      if (!id) continue;
      const version = typeof item.version === 'number' ? item.version : 1;
      stmt.run(collectionName, String(id), JSON.stringify(item), version, now);
    }
  });

  tx(items);
}

/**
 * Retrieves all reference items in a collection.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} collectionName
 * @returns {any[]}
 */
function getReferenceItems(db, collectionName) {
  const rows = db
    .prepare('SELECT data FROM scoped_reference_data WHERE collection_name = ?')
    .all(collectionName);

  return rows.map((r) => JSON.parse(r.data));
}

/**
 * Retrieves a single reference item.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} collectionName
 * @param {string} itemId
 * @returns {any | null}
 */
function getReferenceItem(db, collectionName, itemId) {
  const row = db
    .prepare('SELECT data FROM scoped_reference_data WHERE collection_name = ? AND item_id = ?')
    .get(collectionName, itemId);

  return row ? JSON.parse(row.data) : null;
}

/**
 * Deletes a reference item and records a tombstone.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} collectionName
 * @param {string} itemId
 */
function deleteReferenceItem(db, collectionName, itemId) {
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM scoped_reference_data WHERE collection_name = ? AND item_id = ?').run(collectionName, itemId);
    db.prepare(`
      INSERT INTO tombstones (collection_name, item_id, deleted_at)
      VALUES (?, ?, ?)
      ON CONFLICT(collection_name, item_id) DO UPDATE SET deleted_at = excluded.deleted_at
    `).run(collectionName, itemId, now);
  });
  tx();
}

/**
 * Updates or sets the sync cursor for an entity.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} entityName
 * @param {string} cursorValue
 */
function saveSyncCursor(db, entityName, cursorValue) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO sync_cursor (entity_name, cursor_value, last_synced_at)
    VALUES (?, ?, ?)
    ON CONFLICT(entity_name) DO UPDATE SET
      cursor_value = excluded.cursor_value,
      last_synced_at = excluded.last_synced_at
  `).run(entityName, String(cursorValue), now);
}

/**
 * Retrieves the current sync cursor for an entity.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} entityName
 * @returns {{ entity_name: string, cursor_value: string, last_synced_at: string } | null}
 */
function getSyncCursor(db, entityName) {
  return db
    .prepare('SELECT * FROM sync_cursor WHERE entity_name = ?')
    .get(entityName) || null;
}

/**
 * Retrieves all tombstones for a given collection.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} collectionName
 * @returns {Array<{ collection_name: string, item_id: string, deleted_at: string }>}
 */
function getTombstones(db, collectionName) {
  return db
    .prepare('SELECT * FROM tombstones WHERE collection_name = ?')
    .all(collectionName);
}

module.exports = {
  saveReferenceItems,
  getReferenceItems,
  getReferenceItem,
  deleteReferenceItem,
  saveSyncCursor,
  getSyncCursor,
  getTombstones,
};

