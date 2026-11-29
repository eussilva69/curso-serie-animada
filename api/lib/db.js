/**
 * DB adapter: Upstash Redis (production) or in-memory JSON (local dev).
 * Upstash REST API — no SDK, plain fetch.
 * Collections stored as Redis Hashes: HSET col:name doc_id <json>
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { randomBytes } from 'crypto';
import { join } from 'path';

const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const USE_REDIS = !!(UPSTASH_URL && UPSTASH_TOKEN);

// ---- Upstash REST helpers ----
async function redis(...args) {
  const r = await fetch(`${UPSTASH_URL}/${args.map(encodeURIComponent).join('/')}`, {
    headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }
  });
  const json = await r.json();
  if (json.error) throw new Error(json.error);
  return json.result;
}

async function redisHGet(hash, field) {
  const raw = await redis('HGET', hash, field);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

async function redisHSet(hash, field, value) {
  await redis('HSET', hash, field, JSON.stringify(value));
}

async function redisHGetAll(hash) {
  const result = await redis('HGETALL', hash);
  if (!result || result.length === 0) return {};
  const out = {};
  for (let i = 0; i < result.length; i += 2) {
    try { out[result[i]] = JSON.parse(result[i + 1]); } catch { out[result[i]] = result[i + 1]; }
  }
  return out;
}

async function redisHDel(hash, field) {
  await redis('HDEL', hash, field);
}

// ---- In-memory fallback (local dev) ----
const STORE_PATH = join(process.cwd(), 'data', 'store.json');
let _store = {};

function loadLocal() {
  if (Object.keys(_store).length > 0) return;
  try {
    const dir = join(process.cwd(), 'data');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    if (existsSync(STORE_PATH)) _store = JSON.parse(readFileSync(STORE_PATH, 'utf8'));
  } catch { _store = {}; }
}

function saveLocal() {
  try { writeFileSync(STORE_PATH, JSON.stringify(_store, null, 2), 'utf8'); } catch {}
}

function getLocalCol(name) {
  if (!_store[name]) _store[name] = {};
  return _store[name];
}

// ---- FieldValue shims ----
export const FieldValue = {
  serverTimestamp: () => ({ __type: 'serverTimestamp' }),
  increment: (n) => ({ __type: 'increment', value: n }),
  arrayUnion: (...items) => ({ __type: 'arrayUnion', items }),
  arrayRemove: (...items) => ({ __type: 'arrayRemove', items }),
  delete: () => ({ __type: 'delete' })
};

export const Timestamp = {
  now: () => ({ __type: 'timestamp', value: new Date().toISOString() }),
  fromDate: (d) => ({ __type: 'timestamp', value: d.toISOString() })
};

function applyFieldValues(existing, incoming) {
  const result = { ...existing };
  for (const [key, val] of Object.entries(incoming)) {
    if (val && val.__type === 'serverTimestamp') {
      result[key] = new Date().toISOString();
    } else if (val && val.__type === 'increment') {
      result[key] = (Number(result[key]) || 0) + val.value;
    } else if (val && val.__type === 'arrayUnion') {
      const arr = Array.isArray(result[key]) ? result[key] : [];
      result[key] = [...new Set([...arr, ...val.items])];
    } else if (val && val.__type === 'arrayRemove') {
      const arr = Array.isArray(result[key]) ? result[key] : [];
      result[key] = arr.filter(x => !val.items.includes(x));
    } else if (val && val.__type === 'delete') {
      delete result[key];
    } else {
      result[key] = val;
    }
  }
  return result;
}

// ---- DocumentSnapshot ----
class DocumentSnapshot {
  constructor(id, data) {
    this.id = id;
    this._data = data || null;
    this.exists = data !== null && data !== undefined;
  }
  data() { return this._data ? { ...this._data } : undefined; }
}

// ---- DocumentReference ----
class DocumentReference {
  constructor(colName, id) {
    this._col = colName;
    this.id = id;
  }

  async get() {
    if (USE_REDIS) {
      const d = await redisHGet(`col:${this._col}`, this.id);
      return new DocumentSnapshot(this.id, d);
    }
    loadLocal();
    const col = getLocalCol(this._col);
    const d = col[this.id];
    return new DocumentSnapshot(this.id, d != null ? { ...d } : null);
  }

  async set(data, options = {}) {
    if (USE_REDIS) {
      let stored = data;
      if (options.merge) {
        const existing = await redisHGet(`col:${this._col}`, this.id) || {};
        stored = applyFieldValues(existing, data);
      } else {
        stored = applyFieldValues({}, data);
      }
      await redisHSet(`col:${this._col}`, this.id, stored);
      return;
    }
    loadLocal();
    const col = getLocalCol(this._col);
    col[this.id] = options.merge && col[this.id]
      ? applyFieldValues(col[this.id], data)
      : applyFieldValues({}, data);
    saveLocal();
  }

  async update(data) {
    if (USE_REDIS) {
      const existing = await redisHGet(`col:${this._col}`, this.id);
      if (!existing) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
      await redisHSet(`col:${this._col}`, this.id, applyFieldValues(existing, data));
      return;
    }
    loadLocal();
    const col = getLocalCol(this._col);
    if (!col[this.id]) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
    col[this.id] = applyFieldValues(col[this.id], data);
    saveLocal();
  }

  async create(data) {
    if (USE_REDIS) {
      const existing = await redisHGet(`col:${this._col}`, this.id);
      if (existing) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
      await redisHSet(`col:${this._col}`, this.id, applyFieldValues({}, data));
      return;
    }
    loadLocal();
    const col = getLocalCol(this._col);
    if (col[this.id]) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
    col[this.id] = applyFieldValues({}, data);
    saveLocal();
  }

  async delete() {
    if (USE_REDIS) {
      await redisHDel(`col:${this._col}`, this.id);
      return;
    }
    loadLocal();
    delete getLocalCol(this._col)[this.id];
    saveLocal();
  }
}

// ---- Query ----
class Query {
  constructor(colName) {
    this._col = colName;
    this._filters = [];
    this._orderField = null;
    this._orderDir = 'asc';
    this._limitN = null;
  }

  where(field, op, value) {
    const q = this._clone();
    q._filters.push({ field, op, value });
    return q;
  }

  orderBy(field, dir = 'asc') {
    const q = this._clone();
    q._orderField = field;
    q._orderDir = dir;
    return q;
  }

  limit(n) {
    const q = this._clone();
    q._limitN = n;
    return q;
  }

  _clone() {
    const q = new Query(this._col);
    q._filters = [...this._filters];
    q._orderField = this._orderField;
    q._orderDir = this._orderDir;
    q._limitN = this._limitN;
    return q;
  }

  async get() {
    let raw;
    if (USE_REDIS) {
      raw = await redisHGetAll(`col:${this._col}`);
    } else {
      loadLocal();
      raw = getLocalCol(this._col);
    }

    let docs = Object.entries(raw).map(([id, data]) => new DocumentSnapshot(id, { ...data }));

    for (const { field, op, value } of this._filters) {
      docs = docs.filter(doc => {
        const v = doc._data?.[field];
        if (op === '==') return v === value;
        if (op === '!=') return v !== value;
        if (op === '>') return v > value;
        if (op === '>=') return v >= value;
        if (op === '<') return v < value;
        if (op === '<=') return v <= value;
        if (op === 'array-contains') return Array.isArray(v) && v.includes(value);
        return true;
      });
    }

    if (this._orderField) {
      const f = this._orderField;
      const dir = this._orderDir === 'desc' ? -1 : 1;
      docs.sort((a, b) => {
        const av = a._data?.[f] ?? '';
        const bv = b._data?.[f] ?? '';
        return av < bv ? -dir : av > bv ? dir : 0;
      });
    }

    if (this._limitN !== null) docs = docs.slice(0, this._limitN);

    return { empty: docs.length === 0, docs, forEach: (fn) => docs.forEach(fn) };
  }
}

// ---- CollectionReference ----
class CollectionReference extends Query {
  constructor(name) { super(name); }
  doc(id) {
    return new DocumentReference(this._col, id || randomBytes(10).toString('hex'));
  }
}

// ---- Transaction (sequential, not truly atomic on Redis) ----
async function runTransaction(fn) {
  const ops = [];
  const reads = {};

  const txn = {
    get: async (ref) => {
      const snap = await ref.get();
      reads[`${ref._col}/${ref.id}`] = snap;
      return snap;
    },
    set: (ref, data, opts) => ops.push({ type: 'set', ref, data, opts }),
    update: (ref, data) => ops.push({ type: 'update', ref, data }),
    create: (ref, data) => ops.push({ type: 'create', ref, data }),
    delete: (ref) => ops.push({ type: 'delete', ref })
  };

  await fn(txn);

  for (const op of ops) {
    if (op.type === 'set') await op.ref.set(op.data, op.opts || {});
    else if (op.type === 'update') await op.ref.update(op.data);
    else if (op.type === 'create') await op.ref.create(op.data);
    else if (op.type === 'delete') await op.ref.delete();
  }
}

export function getDb() {
  return { collection: (name) => new CollectionReference(name), runTransaction };
}
