import Dexie, { type Table } from 'dexie';
import type {
  OfflineDictEntryRecord,
  OfflineDictInflectionRecord,
  OfflineDictMetaRecord,
  OfflineDictPackRecord,
  OfflineDictShardRecord,
  ShardKind,
} from './types';

export const OFFLINE_DICT_DB_NAME = 'LookEngOfflineDictDB' as const;
export const OFFLINE_DICT_DB_SCHEMA_VERSION = 2;

/**
 * Isolated IndexedDB store for LookEng's offline dictionary clean core.
 * Kept strictly separate from `TraTuDB` so user study data and JSON backups
 * never mix with static dictionary shards or packs.
 */
export class LookEngOfflineDictDB extends Dexie {
  meta!: Table<OfflineDictMetaRecord, string>;
  shards!: Table<OfflineDictShardRecord, string>;
  entries!: Table<OfflineDictEntryRecord, string>;
  inflections!: Table<OfflineDictInflectionRecord, string>;
  packs!: Table<OfflineDictPackRecord, string>;

  constructor(dbName: string = OFFLINE_DICT_DB_NAME) {
    super(dbName);
    this.version(1).stores({
      meta: '&key',
      shards: '&pk, [datasetVersion+shardId], [datasetVersion+kind], [datasetVersion+lastAccessedAt], datasetVersion',
      entries: '&pk, [datasetVersion+normalizedHeadword], [datasetVersion+shardId], id, datasetVersion',
      inflections:
        '&pk, [datasetVersion+normalizedVariant], [datasetVersion+normalizedLemma], [datasetVersion+canonicalEntryId], [datasetVersion+shardId], [datasetVersion+qualityTier], datasetVersion',
    });
    this.version(OFFLINE_DICT_DB_SCHEMA_VERSION).stores({
      meta: '&key',
      shards:
        '&pk, [datasetVersion+shardId], [datasetVersion+kind], [datasetVersion+lastAccessedAt], [datasetVersion+packId], datasetVersion',
      entries: '&pk, [datasetVersion+normalizedHeadword], [datasetVersion+shardId], id, datasetVersion',
      inflections:
        '&pk, [datasetVersion+normalizedVariant], [datasetVersion+normalizedLemma], [datasetVersion+canonicalEntryId], [datasetVersion+shardId], [datasetVersion+qualityTier], datasetVersion',
      packs: '&pk, [datasetVersion+packId], datasetVersion',
    });
  }
}

export interface OfflineDictImportTx {
  putShard(record: OfflineDictShardRecord): Promise<void>;
  putEntries(records: OfflineDictEntryRecord[]): Promise<void>;
  putInflections(records: OfflineDictInflectionRecord[]): Promise<void>;
  getEntryShardOwners(pks: string[]): Promise<Map<string, string>>;
  getInflectionShardOwners(pks: string[]): Promise<Map<string, string>>;
  deleteEntriesByShard(datasetVersion: string, shardId: string): Promise<void>;
  deleteInflectionsByShard(datasetVersion: string, shardId: string): Promise<void>;
}

export interface OfflineDictStorageAdapter {
  readonly dbName: typeof OFFLINE_DICT_DB_NAME;
  readonly dbSchemaVersion: number;
  getMeta(key: OfflineDictMetaRecord['key']): Promise<OfflineDictMetaRecord | undefined>;
  putMeta(record: OfflineDictMetaRecord): Promise<void>;
  deleteMeta(key: OfflineDictMetaRecord['key']): Promise<void>;
  getPack(datasetVersion: string, packId: string): Promise<OfflineDictPackRecord | undefined>;
  putPack(record: OfflineDictPackRecord): Promise<void>;
  listPacks(datasetVersion?: string): Promise<OfflineDictPackRecord[]>;
  deletePack(datasetVersion: string, packId: string): Promise<void>;
  getShard(datasetVersion: string, shardId: string): Promise<OfflineDictShardRecord | undefined>;
  listShards(datasetVersion?: string, kind?: ShardKind): Promise<OfflineDictShardRecord[]>;
  touchShardAccess(datasetVersion: string, shardId: string, accessedAt: number): Promise<void>;
  queryEntriesByNormalizedHeadword(
    datasetVersion: string,
    normalizedHeadword: string
  ): Promise<OfflineDictEntryRecord[]>;
  queryEntryByCanonicalId(
    datasetVersion: string,
    canonicalEntryId: string
  ): Promise<OfflineDictEntryRecord | undefined>;
  queryInflectionsByNormalizedVariant(
    datasetVersion: string,
    normalizedVariant: string
  ): Promise<OfflineDictInflectionRecord[]>;
  countEntries(datasetVersion?: string): Promise<number>;
  countInflections(datasetVersion?: string): Promise<number>;
  countEntriesByShard?(datasetVersion: string, shardId: string): Promise<number>;
  countInflectionsByShard?(datasetVersion: string, shardId: string): Promise<number>;
  runImportTransaction(fn: (tx: OfflineDictImportTx) => Promise<void>): Promise<void>;
  removeShardAndRecords(datasetVersion: string, shardId: string): Promise<void>;
  deleteDatasetVersionData(datasetVersion: string): Promise<void>;
  clearAll(): Promise<void>;
}

const CHUNK_SIZE = 500;

export class DexieOfflineDictStorage implements OfflineDictStorageAdapter {
  readonly dbName = OFFLINE_DICT_DB_NAME;
  readonly dbSchemaVersion = OFFLINE_DICT_DB_SCHEMA_VERSION;
  private readonly db: LookEngOfflineDictDB;

  constructor(db?: LookEngOfflineDictDB) {
    this.db = db ?? new LookEngOfflineDictDB();
  }

  async getMeta(key: OfflineDictMetaRecord['key']): Promise<OfflineDictMetaRecord | undefined> {
    return this.db.meta.get(key);
  }

  async putMeta(record: OfflineDictMetaRecord): Promise<void> {
    await this.db.meta.put(record);
  }

  async deleteMeta(key: OfflineDictMetaRecord['key']): Promise<void> {
    await this.db.meta.delete(key);
  }

  async getPack(
    datasetVersion: string,
    packId: string
  ): Promise<OfflineDictPackRecord | undefined> {
    return this.db.packs.get(`${datasetVersion}:${packId}`);
  }

  async putPack(record: OfflineDictPackRecord): Promise<void> {
    await this.db.packs.put(record);
  }

  async listPacks(datasetVersion?: string): Promise<OfflineDictPackRecord[]> {
    if (datasetVersion) {
      return this.db.packs.where('datasetVersion').equals(datasetVersion).toArray();
    }
    return this.db.packs.toArray();
  }

  async deletePack(datasetVersion: string, packId: string): Promise<void> {
    await this.db.packs.delete(`${datasetVersion}:${packId}`);
  }

  async getShard(
    datasetVersion: string,
    shardId: string
  ): Promise<OfflineDictShardRecord | undefined> {
    return this.db.shards.get(`${datasetVersion}:${shardId}`);
  }

  async listShards(datasetVersion?: string, kind?: ShardKind): Promise<OfflineDictShardRecord[]> {
    if (datasetVersion && kind) {
      return this.db.shards.where('[datasetVersion+kind]').equals([datasetVersion, kind]).toArray();
    }
    if (datasetVersion) {
      return this.db.shards.where('datasetVersion').equals(datasetVersion).toArray();
    }
    const all = await this.db.shards.toArray();
    return kind ? all.filter((s) => s.kind === kind) : all;
  }

  async touchShardAccess(
    datasetVersion: string,
    shardId: string,
    accessedAt: number
  ): Promise<void> {
    await this.db.shards.update(`${datasetVersion}:${shardId}`, { lastAccessedAt: accessedAt });
  }

  async queryEntriesByNormalizedHeadword(
    datasetVersion: string,
    normalizedHeadword: string
  ): Promise<OfflineDictEntryRecord[]> {
    return this.db.entries
      .where('[datasetVersion+normalizedHeadword]')
      .equals([datasetVersion, normalizedHeadword])
      .toArray();
  }

  async queryEntryByCanonicalId(
    datasetVersion: string,
    canonicalEntryId: string
  ): Promise<OfflineDictEntryRecord | undefined> {
    return this.db.entries.get(`${datasetVersion}:${canonicalEntryId}`);
  }

  async queryInflectionsByNormalizedVariant(
    datasetVersion: string,
    normalizedVariant: string
  ): Promise<OfflineDictInflectionRecord[]> {
    return this.db.inflections
      .where('[datasetVersion+normalizedVariant]')
      .equals([datasetVersion, normalizedVariant])
      .toArray();
  }

  async countEntries(datasetVersion?: string): Promise<number> {
    if (datasetVersion) {
      return this.db.entries.where('datasetVersion').equals(datasetVersion).count();
    }
    return this.db.entries.count();
  }

  async countInflections(datasetVersion?: string): Promise<number> {
    if (datasetVersion) {
      return this.db.inflections.where('datasetVersion').equals(datasetVersion).count();
    }
    return this.db.inflections.count();
  }

  async countEntriesByShard(datasetVersion: string, shardId: string): Promise<number> {
    return this.db.entries.where('[datasetVersion+shardId]').equals([datasetVersion, shardId]).count();
  }

  async countInflectionsByShard(datasetVersion: string, shardId: string): Promise<number> {
    return this.db.inflections.where('[datasetVersion+shardId]').equals([datasetVersion, shardId]).count();
  }

  async runImportTransaction(fn: (tx: OfflineDictImportTx) => Promise<void>): Promise<void> {
    await this.db.transaction('rw', [this.db.shards, this.db.entries, this.db.inflections], async () => {
      const tx: OfflineDictImportTx = {
        putShard: async (record) => {
          await this.db.shards.put(record);
        },
        putEntries: async (records) => {
          for (let i = 0; i < records.length; i += CHUNK_SIZE) {
            await this.db.entries.bulkPut(records.slice(i, i + CHUNK_SIZE));
          }
        },
        putInflections: async (records) => {
          for (let i = 0; i < records.length; i += CHUNK_SIZE) {
            await this.db.inflections.bulkPut(records.slice(i, i + CHUNK_SIZE));
          }
        },
        getEntryShardOwners: async (pks) => {
          const owners = new Map<string, string>();
          for (let i = 0; i < pks.length; i += CHUNK_SIZE) {
            const slice = pks.slice(i, i + CHUNK_SIZE);
            const existing = await this.db.entries.bulkGet(slice);
            for (const row of existing) {
              if (row) owners.set(row.pk, row.shardId);
            }
          }
          return owners;
        },
        getInflectionShardOwners: async (pks) => {
          const owners = new Map<string, string>();
          for (let i = 0; i < pks.length; i += CHUNK_SIZE) {
            const slice = pks.slice(i, i + CHUNK_SIZE);
            const existing = await this.db.inflections.bulkGet(slice);
            for (const row of existing) {
              if (row) owners.set(row.pk, row.shardId);
            }
          }
          return owners;
        },
        deleteEntriesByShard: async (datasetVersion, shardId) => {
          await this.db.entries
            .where('[datasetVersion+shardId]')
            .equals([datasetVersion, shardId])
            .delete();
        },
        deleteInflectionsByShard: async (datasetVersion, shardId) => {
          await this.db.inflections
            .where('[datasetVersion+shardId]')
            .equals([datasetVersion, shardId])
            .delete();
        },
      };
      await fn(tx);
    });
  }

  async removeShardAndRecords(datasetVersion: string, shardId: string): Promise<void> {
    await this.db.transaction('rw', [this.db.shards, this.db.entries, this.db.inflections], async () => {
      await this.db.entries
        .where('[datasetVersion+shardId]')
        .equals([datasetVersion, shardId])
        .delete();
      await this.db.inflections
        .where('[datasetVersion+shardId]')
        .equals([datasetVersion, shardId])
        .delete();
      await this.db.shards.delete(`${datasetVersion}:${shardId}`);
    });
  }

  async deleteDatasetVersionData(datasetVersion: string): Promise<void> {
    await this.db.transaction(
      'rw',
      [this.db.shards, this.db.entries, this.db.inflections, this.db.packs],
      async () => {
        await this.db.entries.where('datasetVersion').equals(datasetVersion).delete();
        await this.db.inflections.where('datasetVersion').equals(datasetVersion).delete();
        await this.db.shards.where('datasetVersion').equals(datasetVersion).delete();
        await this.db.packs.where('datasetVersion').equals(datasetVersion).delete();
      }
    );
  }

  async clearAll(): Promise<void> {
    await this.db.transaction(
      'rw',
      [this.db.meta, this.db.shards, this.db.entries, this.db.inflections, this.db.packs],
      async () => {
        await this.db.meta.clear();
        await this.db.shards.clear();
        await this.db.entries.clear();
        await this.db.inflections.clear();
        await this.db.packs.clear();
      }
    );
  }
}

export interface InMemoryStorageOptions {
  /** Simulates IndexedDB QuotaExceededError when total stored bytes exceed this limit */
  quotaLimitBytes?: number;
  /** Optional custom schema version to test schema upgrade checks */
  dbSchemaVersion?: number;
  /** Optional hook injected mid-import to verify transactional rollback */
  onBeforeShardCommit?: (shardId: string) => void;
}

export function createInMemoryOfflineDictStorage(
  options?: InMemoryStorageOptions
): OfflineDictStorageAdapter & {
  setQuotaLimit: (bytes: number | undefined) => void;
  getUsedBytesEstimate: () => number;
} {
  let meta = new Map<string, OfflineDictMetaRecord>();
  let shards = new Map<string, OfflineDictShardRecord>();
  let entries = new Map<string, OfflineDictEntryRecord>();
  let inflections = new Map<string, OfflineDictInflectionRecord>();
  let packs = new Map<string, OfflineDictPackRecord>();
  let quotaLimitBytes = options?.quotaLimitBytes;
  const dbSchemaVersion = options?.dbSchemaVersion ?? OFFLINE_DICT_DB_SCHEMA_VERSION;

  const estimateBytes = () => {
    let total = 0;
    for (const sh of shards.values()) {
      total += sh.storageSizeBytes;
    }
    return total;
  };

  const checkQuotaForRecords = (pendingExtraBytes: number) => {
    if (quotaLimitBytes !== undefined && estimateBytes() + pendingExtraBytes > quotaLimitBytes) {
      const err = new Error('The quota has been exceeded.');
      err.name = 'QuotaExceededError';
      throw err;
    }
  };

  return {
    dbName: OFFLINE_DICT_DB_NAME,
    dbSchemaVersion,

    setQuotaLimit(bytes: number | undefined) {
      quotaLimitBytes = bytes;
    },

    getUsedBytesEstimate() {
      return estimateBytes();
    },

    async getMeta(key) {
      const rec = meta.get(key);
      return rec ? structuredClone(rec) : undefined;
    },

    async putMeta(record) {
      meta.set(record.key, structuredClone(record));
    },

    async deleteMeta(key) {
      meta.delete(key);
    },

    async getPack(datasetVersion, packId) {
      const rec = packs.get(`${datasetVersion}:${packId}`);
      return rec ? structuredClone(rec) : undefined;
    },

    async putPack(record) {
      packs.set(record.pk, structuredClone(record));
    },

    async listPacks(datasetVersion) {
      const list: OfflineDictPackRecord[] = [];
      for (const p of packs.values()) {
        if (datasetVersion && p.datasetVersion !== datasetVersion) continue;
        list.push(structuredClone(p));
      }
      return list;
    },

    async deletePack(datasetVersion, packId) {
      packs.delete(`${datasetVersion}:${packId}`);
    },

    async getShard(datasetVersion, shardId) {
      const rec = shards.get(`${datasetVersion}:${shardId}`);
      return rec ? structuredClone(rec) : undefined;
    },

    async listShards(datasetVersion, kind) {
      const list: OfflineDictShardRecord[] = [];
      for (const s of shards.values()) {
        if (datasetVersion && s.datasetVersion !== datasetVersion) continue;
        if (kind && s.kind !== kind) continue;
        list.push(structuredClone(s));
      }
      return list;
    },

    async touchShardAccess(datasetVersion, shardId, accessedAt) {
      const key = `${datasetVersion}:${shardId}`;
      const existing = shards.get(key);
      if (existing) {
        shards.set(key, { ...existing, lastAccessedAt: accessedAt });
      }
    },

    async queryEntriesByNormalizedHeadword(datasetVersion, normalizedHeadword) {
      const out: OfflineDictEntryRecord[] = [];
      for (const e of entries.values()) {
        if (e.datasetVersion === datasetVersion && e.normalizedHeadword === normalizedHeadword) {
          out.push(structuredClone(e));
        }
      }
      return out;
    },

    async queryEntryByCanonicalId(datasetVersion, canonicalEntryId) {
      const rec = entries.get(`${datasetVersion}:${canonicalEntryId}`);
      return rec ? structuredClone(rec) : undefined;
    },

    async queryInflectionsByNormalizedVariant(datasetVersion, normalizedVariant) {
      const out: OfflineDictInflectionRecord[] = [];
      for (const inf of inflections.values()) {
        if (inf.datasetVersion === datasetVersion && inf.normalizedVariant === normalizedVariant) {
          out.push(structuredClone(inf));
        }
      }
      return out;
    },

    async countEntries(datasetVersion) {
      if (!datasetVersion) return entries.size;
      let count = 0;
      for (const e of entries.values()) {
        if (e.datasetVersion === datasetVersion) count += 1;
      }
      return count;
    },

    async countInflections(datasetVersion) {
      if (!datasetVersion) return inflections.size;
      let count = 0;
      for (const i of inflections.values()) {
        if (i.datasetVersion === datasetVersion) count += 1;
      }
      return count;
    },

    async countEntriesByShard(datasetVersion, shardId) {
      let count = 0;
      for (const e of entries.values()) {
        if (e.datasetVersion === datasetVersion && e.shardId === shardId) count += 1;
      }
      return count;
    },

    async countInflectionsByShard(datasetVersion, shardId) {
      let count = 0;
      for (const i of inflections.values()) {
        if (i.datasetVersion === datasetVersion && i.shardId === shardId) count += 1;
      }
      return count;
    },

    async runImportTransaction(fn) {
      // Snapshot-and-restore transactional semantics
      const snapShards = new Map(shards);
      const snapEntries = new Map(entries);
      const snapInflections = new Map(inflections);

      try {
        const tx: OfflineDictImportTx = {
          putShard: async (record) => {
            const existing = shards.get(record.pk);
            const delta = record.storageSizeBytes - (existing?.storageSizeBytes ?? 0);
            checkQuotaForRecords(Math.max(0, delta));
            options?.onBeforeShardCommit?.(record.shardId);
            shards.set(record.pk, structuredClone(record));
          },
          putEntries: async (records) => {
            if (quotaLimitBytes !== undefined && records.length > 0) {
              const approxBytes = records.reduce(
                (acc, r) => acc + Buffer.byteLength(JSON.stringify(r), 'utf8'),
                0
              );
              if (approxBytes > quotaLimitBytes && estimateBytes() === 0 && records.length > 0) {
                // Handled primarily by shard storageSizeBytes check in putShard
              }
            }
            for (const r of records) {
              entries.set(r.pk, structuredClone(r));
            }
          },
          putInflections: async (records) => {
            for (const r of records) {
              inflections.set(r.pk, structuredClone(r));
            }
          },
          getEntryShardOwners: async (pks) => {
            const owners = new Map<string, string>();
            for (const pk of pks) {
              const existing = entries.get(pk);
              if (existing) owners.set(pk, existing.shardId);
            }
            return owners;
          },
          getInflectionShardOwners: async (pks) => {
            const owners = new Map<string, string>();
            for (const pk of pks) {
              const existing = inflections.get(pk);
              if (existing) owners.set(pk, existing.shardId);
            }
            return owners;
          },
          deleteEntriesByShard: async (datasetVersion, shardId) => {
            for (const [pk, r] of entries.entries()) {
              if (r.datasetVersion === datasetVersion && r.shardId === shardId) {
                entries.delete(pk);
              }
            }
          },
          deleteInflectionsByShard: async (datasetVersion, shardId) => {
            for (const [pk, r] of inflections.entries()) {
              if (r.datasetVersion === datasetVersion && r.shardId === shardId) {
                inflections.delete(pk);
              }
            }
          },
        };
        await fn(tx);
      } catch (err) {
        shards = snapShards;
        entries = snapEntries;
        inflections = snapInflections;
        throw err;
      }
    },

    async removeShardAndRecords(datasetVersion, shardId) {
      for (const [pk, r] of entries.entries()) {
        if (r.datasetVersion === datasetVersion && r.shardId === shardId) {
          entries.delete(pk);
        }
      }
      for (const [pk, r] of inflections.entries()) {
        if (r.datasetVersion === datasetVersion && r.shardId === shardId) {
          inflections.delete(pk);
        }
      }
      shards.delete(`${datasetVersion}:${shardId}`);
    },

    async deleteDatasetVersionData(datasetVersion) {
      for (const [pk, r] of entries.entries()) {
        if (r.datasetVersion === datasetVersion) entries.delete(pk);
      }
      for (const [pk, r] of inflections.entries()) {
        if (r.datasetVersion === datasetVersion) inflections.delete(pk);
      }
      for (const [pk, s] of shards.entries()) {
        if (s.datasetVersion === datasetVersion) shards.delete(pk);
      }
      for (const [pk, p] of packs.entries()) {
        if (p.datasetVersion === datasetVersion) packs.delete(pk);
      }
    },

    async clearAll() {
      meta.clear();
      shards.clear();
      entries.clear();
      inflections.clear();
      packs.clear();
    },
  };
}
