import { expect, it, vi } from 'vitest';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';

const authority = {
  accountGeneration: 1,
  deviceGeneration: 1,
  deviceId: crypto.randomUUID(),
};
async function permit(box: AnalyticsOutbox, owner: string) {
  const existing = await box.consent(owner);
  return (
    existing ??
    (await box.transitionConsent(owner, null, authority)) ??
    (await box.consent(owner))!
  );
}
async function append(
  box: AnalyticsOutbox,
  owner: string,
  event: Parameters<AnalyticsOutbox['append']>[1],
) {
  return box.append(owner, event, (await permit(box, owner)).epoch);
}
async function appendSource(
  box: AnalyticsOutbox,
  owner: string,
  event: Parameters<AnalyticsOutbox['appendSource']>[1],
  sourceTime = false,
) {
  return box.appendSource(
    owner,
    event,
    sourceTime,
    (await permit(box, owner)).epoch,
  );
}
function event() {
  return {
    schemaVersion: 1,
    eventId: crypto.randomUUID(),
    installId: crypto.randomUUID(),
    launchId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    platform: 'macos',
    build: 'test',
    storage: 'local',
    actor: 'human',
    data: { type: 'app.ready' },
  } as const;
}

it('acknowledges only requested owner IDs without traversing the backlog', async () => {
  const box = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const entries = Array.from({ length: 30 }, event);
  for (const entry of entries) await append(box, 'a', entry);
  await append(box, 'b', entries[0]!);
  await box.quarantine('a', [entries[0]!.eventId]);
  const cursor = vi.spyOn(IDBCursor.prototype, 'continue');
  try {
    await box.ack('a', [
      entries[0]!.eventId,
      entries[0]!.eventId,
      crypto.randomUUID(),
    ]);
    expect(cursor).not.toHaveBeenCalled();
  } finally {
    cursor.mockRestore();
  }
  expect((await box.health('a')).records).toBe(29);
  expect((await box.health('a')).quarantined).toBe(1);
  expect(await box.readBatch('b')).toEqual([entries[0]]);
  await box.close();
});

it('prunes only expired entries for the requested owner', async () => {
  let now = Date.now();
  const box = new AnalyticsOutbox({
    name: crypto.randomUUID(),
    now: () => now,
  });
  const expired = event();
  await append(box, 'a', expired);
  await append(box, 'b', event());
  now += 91 * 86400000;
  const fresh = Array.from({ length: 30 }, event);
  for (const entry of fresh) await append(box, 'a', entry);
  const cursor = vi.spyOn(IDBCursor.prototype, 'continue');
  try {
    await box.prune('a');
    expect(cursor).toHaveBeenCalledTimes(1);
  } finally {
    cursor.mockRestore();
  }
  expect((await box.health('a')).expired).toBe(1);
  expect((await box.health('a')).records).toBe(30);
  expect(await box.readBatch('a')).toEqual(fresh.slice(0, 20));
  expect((await box.health('b')).records).toBe(1);
  await box.close();
});

it('retains source identity after acknowledgement and a new launch', async () => {
  const name = crypto.randomUUID();
  const first = new AnalyticsOutbox({ name });
  const original = event();
  expect(await appendSource(first, 'account-a', original)).toBe('stored');
  expect(
    await appendSource(first, 'account-a', {
      ...original,
      launchId: crypto.randomUUID(),
      build: 'new',
    }),
  ).toBe('duplicate');
  await first.ack('account-a', [original.eventId]);
  await first.close();
  const second = new AnalyticsOutbox({ name });
  expect(
    await appendSource(second, 'account-a', {
      ...original,
      launchId: crypto.randomUUID(),
      build: 'new',
    }),
  ).toBe('duplicate');
  expect(await second.readBatch('account-a')).toEqual([]);
  expect(
    await appendSource(second, 'account-a', { ...original, actor: 'agent' }),
  ).toBe('conflict');
  await second.close();
});

it('serializes concurrent source appends and reports bounded receipt expiry', async () => {
  let now = Date.now();
  const name = crypto.randomUUID();
  const options = { name, now: () => now, maxSourceRecords: 1 };
  const a = new AnalyticsOutbox(options);
  const b = new AnalyticsOutbox(options);
  const first = event();
  expect(
    (
      await Promise.all([
        appendSource(a, 'a', first),
        appendSource(b, 'a', first),
      ])
    ).sort(),
  ).toEqual(['duplicate', 'stored']);
  expect(await appendSource(b, 'a', event())).toBe('capacity-reached');
  expect((await a.health('a')).sourceDropped).toBe(1);
  now += 91 * 86400000;
  expect(await appendSource(b, 'a', event())).toBe('stored');
  expect((await a.health('a')).sourceExpired).toBe(1);
  expect(await a.readBatch('a')).toHaveLength(2);
  await a.close();
  await b.close();
});

it('upgrades an existing v1 database without losing its queued facts', async () => {
  const name = crypto.randomUUID();
  const original = event();
  const request = indexedDB.open(name, 1);
  await new Promise<void>((resolve, reject) => {
    request.onupgradeneeded = () => {
      const events = request.result.createObjectStore('events', {
        keyPath: 'sequence',
        autoIncrement: true,
      });
      events.createIndex('owner', 'owner');
      events.createIndex('identity', ['owner', 'event.eventId'], {
        unique: true,
      });
      request.result.createObjectStore('health');
      request.result.createObjectStore('identity');
      events.add({
        owner: 'a',
        event: original,
        bytes: 1,
        queuedAt: Date.now(),
      });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  const upgraded = new AnalyticsOutbox({ name });
  expect(await upgraded.readBatch('a')).toEqual([original]);
  expect(await upgraded.appendSource('a', original)).toBe('denied');
  await upgraded.close();
});

it('upgrades v2 events and source receipts while indexing existing expiry times', async () => {
  const name = crypto.randomUUID();
  const original = event();
  const now = Date.now();
  const request = indexedDB.open(name, 2);
  await new Promise<void>((resolve, reject) => {
    request.onupgradeneeded = () => {
      const db = request.result;
      const events = db.createObjectStore('events', {
        keyPath: 'sequence',
        autoIncrement: true,
      });
      events.createIndex('owner', 'owner');
      events.createIndex('identity', ['owner', 'event.eventId'], {
        unique: true,
      });
      events.add({
        owner: 'a',
        event: original,
        bytes: 1,
        queuedAt: now - 91 * 86400000,
      });
      const health = db.createObjectStore('health');
      const state = {
        records: 1,
        bytes: 1,
        dropped: 0,
        expired: 0,
        conflicts: 0,
        quarantined: 0,
        sourceDropped: 0,
        sourceExpired: 0,
      };
      health.put(state, 'a');
      health.put(state, '\u0000global');
      db.createObjectStore('identity');
      const sources = db.createObjectStore('sources', {
        keyPath: ['owner', 'eventId'],
      });
      sources.createIndex('createdAt', 'createdAt');
      sources.createIndex('owner', 'owner');
      sources.add({
        owner: 'a',
        eventId: original.eventId,
        fingerprint: JSON.stringify([original.actor, original.data]),
        createdAt: now,
        bytes: 1,
      });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  const box = new AnalyticsOutbox({ name, now: () => now });
  await box.prune('a');
  expect(await box.readBatch('a')).toEqual([]);
  expect((await box.health('a')).expired).toBe(1);
  expect(await box.appendSource('a', original)).toBe('denied');
  await box.close();
});

it('credits expired receipts to their original owners', async () => {
  let now = Date.now();
  const box = new AnalyticsOutbox({
    name: crypto.randomUUID(),
    now: () => now,
  });
  await appendSource(box, 'a', event());
  await appendSource(box, 'b', event());
  now += 91 * 86400000;
  await appendSource(box, 'c', event());
  expect((await box.health('a')).sourceExpired).toBe(1);
  expect((await box.health('b')).sourceExpired).toBe(1);
  expect((await box.health('c')).sourceExpired).toBe(0);
  await box.close();
});

it('releases receipt capacity when an owner is cleared', async () => {
  const box = new AnalyticsOutbox({
    name: crypto.randomUUID(),
    maxSourceRecords: 1,
  });
  expect(await appendSource(box, 'a', event())).toBe('stored');
  await box.clear('a');
  expect(await appendSource(box, 'b', event())).toBe('stored');
  await box.close();
});

it('survives a new connection, scopes acknowledgements to the owner and preserves uncertain delivery', async () => {
  const name = crypto.randomUUID();
  const first = new AnalyticsOutbox({ name });
  const e = event();
  expect(await append(first, 'account-a', e)).toBe('stored');
  expect(await append(first, 'account-a', e)).toBe('duplicate');
  await first.close();
  const second = new AnalyticsOutbox({ name });
  expect(await second.readBatch('account-a')).toEqual([e]);
  await second.ack('account-b', [e.eventId]);
  expect(await second.readBatch('account-a')).toEqual([e]);
  await second.ack('account-a', [e.eventId]);
  expect(await second.readBatch('account-a')).toEqual([]);
  await second.close();
});

it('bounds the entire installation across accounts and records losses without replacing facts', async () => {
  const outbox = new AnalyticsOutbox({
    name: crypto.randomUUID(),
    maxRecords: 1,
  });
  const e = event();
  expect(await append(outbox, 'a', e)).toBe('stored');
  expect(await append(outbox, 'b', event())).toBe('capacity-reached');
  expect((await outbox.health('b')).dropped).toBe(1);
  expect(await append(outbox, 'a', { ...e, build: 'changed' })).toBe(
    'conflict',
  );
  expect(await outbox.readBatch('a')).toEqual([e]);
  await outbox.close();
});

it('two connections keep each other’s appends when acknowledging a batch', async () => {
  const name = crypto.randomUUID();
  const a = new AnalyticsOutbox({ name });
  const b = new AnalyticsOutbox({ name });
  const one = event();
  const two = event();
  await append(a, 'a', one);
  await append(b, 'a', two);
  await a.ack('a', [one.eventId]);
  expect(await b.readBatch('a')).toEqual([two]);
  await a.close();
  await b.close();
});

it('expires abandoned anonymous journeys even when their owner never signs in again', async () => {
  let now = Date.now();
  const box = new AnalyticsOutbox({
    name: crypto.randomUUID(),
    now: () => now,
  });
  await append(box, 'journey:abandoned', event());
  now += 91 * 86400000;
  await box.pruneAll();
  expect(await box.readBatch('journey:abandoned')).toEqual([]);
  await box.close();
});
