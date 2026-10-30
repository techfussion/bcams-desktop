export declare function saveReferenceItems(db: any, collectionName: string, items: any[]): void;
export declare function getReferenceItems<T = any>(db: any, collectionName: string): T[];
export declare function getReferenceItem<T = any>(db: any, collectionName: string, itemId: string): T | null;
export declare function deleteReferenceItem(db: any, collectionName: string, itemId: string): void;
export declare function saveSyncCursor(db: any, entityName: string, cursorValue: string): void;
export declare function getSyncCursor(
  db: any,
  entityName: string
): { entity_name: string; cursor_value: string; last_synced_at: string } | null;
export declare function getTombstones(
  db: any,
  collectionName: string
): Array<{ collection_name: string; item_id: string; deleted_at: string }>;

