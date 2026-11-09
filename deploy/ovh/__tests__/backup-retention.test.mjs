import test from 'node:test';
import assert from 'node:assert/strict';
import { selectRetention } from '../backups/retention.mjs';
const now = new Date('2026-11-09T12:00:00Z');
const snapshot = (id, time, kind = 'daily', state = 'healthy') => ({
  id: id.toString(16).padStart(64, '0'),
  time,
  tags: ['crystal-backup-v1', `kind:${kind}`, `state:${state}`],
});
test('many deployments retain only latest daily and predeploy per UTC date, capped at 14', () => {
  const input = [];
  for (let day = 1; day <= 9; day++)
    for (let hour = 0; hour < 20; hour++)
      input.push(
        snapshot(
          day * 100 + hour,
          `2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`,
          hour === 0 ? 'daily' : 'predeploy',
        ),
      );
  const result = selectRetention(input, {
    now: new Date('2026-11-09T23:00:00Z'),
  });
  assert.equal(result.keep.length, 14);
  assert.equal(result.forget.length, input.length - 14);
  assert.ok(
    result.keep.every(
      (s) => new Date(s.time) >= new Date('2026-11-03T00:00:00Z'),
    ),
  );
});
test('missing days do not extend the calendar window and offsets use UTC dates', () => {
  const input = [
    snapshot(1, '2026-10-01T12:00:00Z'),
    snapshot(2, '2026-11-02T23:30:00-01:00'),
    snapshot(3, now.toISOString()),
  ];
  const result = selectRetention(input, { now });
  assert.deepEqual(
    result.keep.map((s) => s.id),
    [input[1].id, input[2].id],
  );
  assert.deepEqual(
    result.forget.map((s) => s.id),
    [input[0].id],
  );
});
test('foreign snapshots remain untouched; pending candidates never count as healthy', () => {
  const foreign = { ...snapshot(1, now.toISOString()), tags: ['other'] };
  const pending = snapshot(2, now.toISOString(), 'daily', 'pending');
  const healthy = snapshot(3, now.toISOString());
  const result = selectRetention([foreign, pending, healthy], { now });
  assert.deepEqual(result.keep, [healthy]);
  assert.deepEqual(result.forget, [pending]);
});
test('malformed managed metadata, duplicate ids and future times fail closed', () => {
  for (const input of [
    [{ ...snapshot(1, now.toISOString()), id: '--all' }],
    [snapshot(1, 'invalid')],
    [snapshot(1, '2026-11-10T00:00:00Z')],
    [snapshot(1, now.toISOString(), 'unknown')],
    [snapshot(1, now.toISOString(), 'daily', 'unknown')],
    [snapshot(1, now.toISOString()), snapshot(1, now.toISOString())],
  ])
    assert.throws(() => selectRetention(input, { now }));
});
test('ties resolve deterministically and leap-day dates are handled', () => {
  const first = snapshot(1, '2024-02-29T23:00:00Z');
  const last = snapshot(2, first.time);
  assert.deepEqual(
    selectRetention([last, first], { now: new Date('2024-03-01T00:00:00Z') })
      .keep,
    [last],
  );
});
test('a verified replacement wins second-resolution timestamp ties regardless of hash order', () => {
  const previous = snapshot(255, now.toISOString(), 'predeploy');
  const fresh = snapshot(1, now.toISOString(), 'predeploy');
  const result = selectRetention([previous, fresh], {
    now,
    preferredId: fresh.id,
  });
  assert.deepEqual(result.keep, [fresh]);
});
