/**
 * In-memory store with Firestore-compatible API.
 * Persists to data/store.json for local dev.
 * Production: use STORE_PATH env var or set up a real DB adapter.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { randomBytes } from 'crypto';
import { join } from 'path';

const STORE_PATH = process.env.STORE_PATH || join(process.cwd(), 'data', 'store.json');

let _store = {};

function loadStore() {
  if (Object.keys(_store).length > 0) return;
  try {
    const dir = join(process.cwd(), 'data');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    if (existsSync(STORE_PATH)) {
      _store = JSON.parse(readFileSync(STORE_PATH, 'utf8'));
    }
  } catch { _store = {}; }
}

function saveStore() {
  try {
    writeFileSync(STORE_PATH, JSON.stringify(_store, null, 2), 'utf8');
  } catch (e) {
    console.warn('[DB] Could not persist store:', e.message);
  }
}

function getCollection(name) {
  if (!_store[name]) _store[name] = {};
  return _store[name];
}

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

class DocumentSnapshot {
  constructor(id, data) {
    this.id = id;
    this._data = data || null;
    this.exists = data !== null && data !== undefined;
  }
  data() { return this._data ? { ...this._data } : undefined; }
}

class DocumentReference {
  constructor(collectionName, id) {
    this._col = collectionName;
    this.id = id;
  }

  async get() {
    loadStore();
    const col = getCollection(this._col);
    const d = col[this.id];
    return new DocumentSnapshot(this.id, d != null ? { ...d } : null);
  }

  async set(data, options = {}) {
    loadStore();
    const col = getCollection(this._col);
    if (options.merge && col[this.id]) {
      col[this.id] = applyFieldValues(col[this.id], data);
    } else {
      col[this.id] = applyFieldValues({}, data);
    }
    saveStore();
  }

  async update(data) {
    loadStore();
    const col = getCollection(this._col);
    if (!col[this.id]) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
    col[this.id] = applyFieldValues(col[this.id], data);
    saveStore();
  }

  async create(data) {
    loadStore();
    const col = getCollection(this._col);
    if (col[this.id]) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
    col[this.id] = applyFieldValues({}, data);
    saveStore();
  }

  async delete() {
    loadStore();
    const col = getCollection(this._col);
    delete col[this.id];
    saveStore();
  }
}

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
    loadStore();
    const col = getCollection(this._col);
    let docs = Object.entries(col).map(([id, data]) => new DocumentSnapshot(id, { ...data }));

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

    return {
      empty: docs.length === 0,
      docs,
      forEach: (fn) => docs.forEach(fn)
    };
  }
}

class CollectionReference extends Query {
  constructor(name) {
    super(name);
  }

  doc(id) {
    const docId = id || randomBytes(10).toString('hex');
    return new DocumentReference(this._col, docId);
  }
}

// Lightweight transaction: collect operations, apply atomically in memory
async function runTransaction(fn) {
  loadStore();
  const ops = [];

  const txnProxy = {
    get: (ref) => ref.get(),
    set: (ref, data, opts) => { ops.push({ type: 'set', ref, data, opts }); },
    update: (ref, data) => { ops.push({ type: 'update', ref, data }); },
    create: (ref, data) => { ops.push({ type: 'create', ref, data }); },
    delete: (ref) => { ops.push({ type: 'delete', ref }); }
  };

  await fn(txnProxy);

  for (const op of ops) {
    const col = getCollection(op.ref._col);
    if (op.type === 'set') {
      if (op.opts?.merge && col[op.ref.id]) {
        col[op.ref.id] = applyFieldValues(col[op.ref.id], op.data);
      } else {
        col[op.ref.id] = applyFieldValues({}, op.data);
      }
    } else if (op.type === 'update') {
      if (!col[op.ref.id]) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
      col[op.ref.id] = applyFieldValues(col[op.ref.id], op.data);
    } else if (op.type === 'create') {
      if (col[op.ref.id]) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
      col[op.ref.id] = applyFieldValues({}, op.data);
    } else if (op.type === 'delete') {
      delete col[op.ref.id];
    }
  }
  saveStore();
}

export function getDb() {
  loadStore();
  return {
    collection: (name) => new CollectionReference(name),
    runTransaction
  };
}
