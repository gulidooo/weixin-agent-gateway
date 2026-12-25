import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SessionStore, type SqlExecutor } from '../src/session-store';

function createMemorySql(): SqlExecutor {
  const db = new DatabaseSync(':memory:');
  return {
    exec<T extends Record<string, SqlStorageValue> = Record<string, SqlStorageValue>>(
      query: string,
      ...bindings: unknown[]
    ) {
      const stmt = db.prepare(query);
      const isSelect = /^\s*SELECT\b/i.test(query);
      if (isSelect) {
        const rows = stmt.all(...(bindings as any[])) as unknown as T[];
        return { toArray: () => rows };
      }
      stmt.run(...(bindings as any[]));
      return { toArray: () => [] as T[] };
    },
  };
}

test('SessionStore bootstraps default session and tracks touches', () => {
  const store = new SessionStore(createMemorySql());
  store.init();

  const active = store.getActiveSession(1000);
  assert.equal(active.id, 'default');
  assert.equal(active.name, 'default');
  assert.equal(active.status, 'active');
  assert.equal(active.messageCount, 0);

  store.touchSession('default', 2000, 3);
  const updated = store.getActiveSession(2500);
  assert.equal(updated.messageCount, 3);
  assert.equal(updated.updatedAt, 2000);
});

test('SessionStore createNewSession archives previous and activates new', () => {
  const store = new SessionStore(createMemorySql());
  store.init();
  store.touchSession('default', 1500, 2);

  const { previous, current } = store.createNewSession('投资复盘', 'grok', 2000);
  assert.equal(previous?.id, 'default');
  assert.equal(previous?.status, 'archived');
  assert.equal(previous?.archivedAt, 2000);
  assert.equal(current.name, '投资复盘');
  assert.equal(current.status, 'active');
  assert.equal(current.target, 'grok');

  const active = store.getActiveSession(2100);
  assert.equal(active.id, current.id);

  const list = store.listSessions(10);
  assert.equal(list.length, 2);
  assert.equal(list[0]!.id, current.id);
});

test('SessionStore switchSession supports exact id, case-insensitive name, unique prefix, and ambiguity', () => {
  const store = new SessionStore(createMemorySql());
  store.init();
  store.getActiveSession(1000);
  const s1 = store.createNewSession('AlphaResearch', '', 2000).current;
  const s2 = store.createNewSession('AlphaTrading', '', 3000).current;

  // Ambiguous prefix
  const ambig = store.switchSession('alpha', 3500);
  assert.equal(ambig.ok, false);
  if (!ambig.ok) {
    assert.equal(ambig.reason, 'ambiguous');
    assert.equal(ambig.matches?.length, 2);
  }

  // Case-insensitive exact name
  const sw1 = store.switchSession('alpharesearch', 4000);
  assert.equal(sw1.ok, true);
  if (sw1.ok) {
    assert.equal(sw1.current.id, s1.id);
    assert.equal(sw1.current.status, 'active');
    assert.equal(sw1.previous?.id, s2.id);
    assert.equal(sw1.previous?.status, 'paused');
  }

  // Unique prefix
  const sw2 = store.switchSession('def', 5000);
  assert.equal(sw2.ok, true);
  if (sw2.ok) assert.equal(sw2.current.id, 'default');

  // Exact ID
  const sw3 = store.switchSession(s2.id, 6000);
  assert.equal(sw3.ok, true);
  if (sw3.ok) assert.equal(sw3.current.id, s2.id);

  // Not found
  const miss = store.switchSession('nonexistent', 7000);
  assert.equal(miss.ok, false);
  if (!miss.ok) assert.equal(miss.reason, 'not_found');
});

test('SessionStore setSessionTarget binds and clears target', () => {
  const store = new SessionStore(createMemorySql());
  store.init();
  store.getActiveSession(1000);

  const bound = store.setSessionTarget('default', 'AGY', 2000);
  assert.equal(bound?.target, 'agy');
  assert.equal(store.getActiveSession(2100).target, 'agy');

  const cleared = store.setSessionTarget('default', '', 3000);
  assert.equal(cleared?.target, '');
  assert.equal(store.setSessionTarget('missing-id', 'orca', 3000), null);
});

test('SessionStore createNewSession auto-names using Beijing time (UTC+8)', () => {
  const store = new SessionStore(createMemorySql());
  store.init();
  const ts = Date.UTC(2026, 11, 25, 7, 6, 0); // 2026-12-25 07:06 UTC = 15:06 CST (UTC+8)
  const { current } = store.createNewSession(undefined, '', ts);
  assert.equal(current.name, 'session-20261225-1506');
});
