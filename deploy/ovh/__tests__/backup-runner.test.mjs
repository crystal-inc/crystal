import test from 'node:test';
import assert from 'node:assert/strict';
import { runBackup } from '../backups/runner.mjs';
import { MANAGED_TAG } from '../backups/retention.mjs';
function harness({ fail, journal, snapshots = [] } = {}) {
  const calls = [];
  let sequence = 10,
    compactFailure = fail === 'prune';
  const host = {
    calls,
    snapshots,
    journal,
    kind: 'predeploy',
    now: () => new Date('2026-11-09T12:00:00Z'),
    async recover() {
      calls.push('recover');
    },
    async list() {
      return [...this.snapshots];
    },
    readJournal() {
      return this.journal;
    },
    writeJournal(value) {
      this.journal = value;
      calls.push('journal');
    },
    async reserve() {
      calls.push('reserve');
      if (fail === 'space') throw Error('space');
    },
    async capture() {
      calls.push('capture');
      if (fail === 'capture') throw Error('capture');
      return { bytes: 100 };
    },
    async save({ run, at, kind }) {
      calls.push('save');
      const id = (++sequence).toString(16).padStart(64, '0');
      this.snapshots.push({
        id,
        time: at,
        tags: [MANAGED_TAG, `kind:${kind}`, 'state:pending', `run:${run}`],
      });
      if (fail === 'partial') throw Error('restic exit 3');
      return id;
    },
    async verify() {
      calls.push('verify');
      if (fail === 'verify') throw Error('verify');
    },
    async promote(run) {
      calls.push('promote');
      const s = this.snapshots.find((s) => s.tags.includes(`run:${run}`));
      s.tags = s.tags.map((t) => (t === 'state:pending' ? 'state:healthy' : t));
      return s.id;
    },
    async forget(ids) {
      calls.push('forget');
      this.snapshots = this.snapshots.filter((s) => !ids.includes(s.id));
    },
    async prune() {
      calls.push('prune');
      if (compactFailure) throw Error('prune');
    },
    async complete(receipt) {
      calls.push('complete');
      this.receipt = receipt;
      this.journal = null;
    },
    async clearJournal() {
      calls.push('clear');
      this.journal = null;
    },
    async cleanup() {
      calls.push('cleanup');
    },
    fixPrune() {
      compactFailure = false;
    },
  };
  return host;
}
const old = {
  id: '1'.repeat(64),
  time: '2026-11-09T08:00:00Z',
  tags: [MANAGED_TAG, 'kind:predeploy', 'state:healthy'],
};
test('fresh predeploy replaces same-day predecessor only after successful verification', async () => {
  const h = harness({ snapshots: [old] });
  const receipt = await runBackup('predeploy', h);
  assert.equal(receipt.kind, 'predeploy');
  assert.notEqual(receipt.snapshotId, old.id);
  assert.equal(h.snapshots.length, 1);
  assert.ok(h.calls.indexOf('verify') < h.calls.indexOf('forget'));
  assert.ok(h.calls.indexOf('promote') < h.calls.indexOf('forget'));
});
for (const fail of ['capture', 'partial', 'verify', 'space'])
  test(`${fail} failure cannot remove or replace healthy history`, async () => {
    const h = harness({ fail, snapshots: [old] });
    await assert.rejects(runBackup('predeploy', h));
    assert.ok(h.snapshots.some((s) => s.id === old.id));
    assert.ok(!h.calls.includes('forget'));
    assert.ok(h.calls.includes('cleanup'));
  });
test('daily rerun skips capture while each predeploy stays fresh', async () => {
  const h = harness();
  await runBackup('daily', h);
  await runBackup('daily', h);
  assert.equal(h.calls.filter((s) => s === 'save').length, 1);
  await runBackup('predeploy', h);
  await runBackup('predeploy', h);
  assert.equal(h.calls.filter((s) => s === 'save').length, 3);
  assert.equal(h.snapshots.length, 2);
});
test('failed prune cannot accumulate new candidates on subsequent runs', async () => {
  const h = harness({ fail: 'prune', snapshots: [old] });
  await assert.rejects(runBackup('predeploy', h));
  assert.ok(h.journal);
  const saves = h.calls.filter((s) => s === 'save').length;
  await assert.rejects(runBackup('predeploy', h));
  assert.equal(h.calls.filter((s) => s === 'save').length, saves);
  h.fixPrune();
  await runBackup('predeploy', h);
  assert.equal(h.snapshots.length, 1);
  assert.equal(h.journal, null);
});
test('interrupted partial run is discarded before retry and never replaces last good history', async () => {
  const pending = {
    id: '2'.repeat(64),
    time: old.time,
    tags: [MANAGED_TAG, 'kind:predeploy', 'state:pending', 'run:interrupted'],
  };
  const h = harness({
    journal: { run: 'interrupted', at: old.time, kind: 'predeploy' },
    snapshots: [old, pending],
  });
  await runBackup('predeploy', h);
  assert.ok(h.calls.indexOf('forget') < h.calls.indexOf('capture'));
  assert.ok(!h.snapshots.some((s) => s.id === pending.id));
});
test('unknown managed pending snapshot without journal refuses to create more', async () => {
  const h = harness({
    snapshots: [{ ...old, tags: [MANAGED_TAG, 'kind:daily', 'state:pending'] }],
  });
  await assert.rejects(runBackup('daily', h));
  assert.ok(!h.calls.includes('capture'));
});
test('recovery does not purge all healthy copies after a long outage', async () => {
  const h = harness({
    journal: { run: 'interrupted', at: '2026-10-01T00:00:00Z', kind: 'daily' },
    snapshots: [{ ...old, time: '2026-10-01T00:00:00Z' }],
  });
  h.capture = async () => {
    throw Error('export failed');
  };
  await assert.rejects(runBackup('daily', h));
  assert.ok(h.snapshots.some((s) => s.id === old.id));
});
