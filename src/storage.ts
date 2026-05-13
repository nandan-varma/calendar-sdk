import type { CalendarStorage, EntityStore, KeyValueStore, MappingStore, SyncCursor, SyncStore } from './types.js';
import { sdkError } from './errors.js';

export const createMemoryStorage = (): CalendarStorage => ({
  accounts: entityStore(),
  sessions: keyValueStore(),
  calendars: entityStore(),
  events: entityStore(),
  sync: syncStore(),
  subscriptions: entityStore(),
  mappings: mappingStore()
});

const entityStore = <T extends { id: string }>(): EntityStore<T> => {
  const values = new Map<string, T>();
  return {
    async get(id) {
      return values.get(id);
    },
    async list(filter) {
      const all = [...values.values()];
      return filter ? all.filter(filter) : all;
    },
    async put(value) {
      values.set(value.id, structuredCloneSafe(value));
      return value;
    },
    async delete(id) {
      values.delete(id);
    }
  };
};

const keyValueStore = <T>(): KeyValueStore<T> => {
  const values = new Map<string, T>();
  return {
    async get(key) {
      return values.get(key);
    },
    async put(key, value) {
      values.set(key, structuredCloneSafe(value));
    },
    async delete(key) {
      values.delete(key);
    }
  };
};

const syncStore = (): SyncStore => {
  const base = entityStore<SyncCursor>();
  return {
    ...base,
    async putAtomic(previous, next) {
      const current = await base.get(next.id);
      if ((previous?.token ?? '') !== (current?.token ?? '')) {
        throw sdkError({ code: 'CONFLICT', message: 'Sync cursor changed during atomic update.', retryable: true });
      }
      return base.put(next);
    }
  };
};

const mappingStore = (): MappingStore => {
  const values = new Map<string, string>();
  const key = (provider: string, accountId: string, kind: string, providerId: string) => `${provider}:${accountId}:${kind}:${providerId}`;
  return {
    async get(provider, accountId, kind, providerId) {
      return values.get(key(provider, accountId, kind, providerId));
    },
    async put(provider, accountId, kind, providerId, sdkId) {
      values.set(key(provider, accountId, kind, providerId), sdkId);
    },
    async delete(provider, accountId, kind, providerId) {
      values.delete(key(provider, accountId, kind, providerId));
    }
  };
};

const structuredCloneSafe = <T>(value: T): T => {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
};
