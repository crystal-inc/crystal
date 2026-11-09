import { randomUUID } from 'node:crypto';
import {
  managedSnapshots,
  selectRetention,
  MAX_SNAPSHOTS,
} from './retention.mjs';
const day = (value) => new Date(value).toISOString().slice(0, 10);
async function rotate(host, now, preferredId) {
  const inventory = await host.list();
  const selection = selectRetention(inventory, { now, preferredId });
  if (selection.keep.length === 0)
    throw Error('No healthy in-window backup; refusing rotation');
  if (selection.forget.length)
    await host.forget(selection.forget.map((s) => s.id));
  await host.prune();
}
async function reconcile(host, journal) {
  if (
    !journal ||
    !/^[a-zA-Z0-9-]{1,80}$/.test(journal.run) ||
    !['daily', 'predeploy'].includes(journal.kind) ||
    !Number.isFinite(new Date(journal.at).getTime()) ||
    new Date(journal.at) > host.now()
  )
    throw Error(
      'Invalid unfinished backup journal; manual inspection required',
    );
  const owned = managedSnapshots(await host.list(), host.now());
  const candidates = owned.filter((s) => s.tags.includes(`run:${journal.run}`));
  const healthy = candidates.filter((s) => s.tags.includes('state:healthy'));
  if (healthy.length > 1)
    throw Error('Ambiguous unfinished backup; refusing cleanup');
  if (healthy.length) {
    await host.verify();
    // Complete the interrupted rotation against its original date. A long
    // outage must not turn recovery into deleting every last healthy copy.
    await rotate(host, new Date(journal.at), healthy[0].id);
    await host.complete({
      ...journal,
      snapshotId: healthy[0].id,
      recovered: true,
    });
  } else {
    if (candidates.length) await host.forget(candidates.map((s) => s.id));
    // Also reclaims unreferenced packs left by a failed backup without a snapshot.
    await host.prune();
    await host.clearJournal();
  }
}
/** Host operations are injected at the process/filesystem boundary for failure tests. */
export async function runBackup(kind, host, { force = false } = {}) {
  if (!['daily', 'predeploy'].includes(kind))
    throw Error('Unknown backup kind');
  try {
    await host.recover();
    const journal = host.readJournal();
    if (journal) await reconcile(host, journal);
    const now = host.now();
    const owned = managedSnapshots(await host.list(), now);
    if (owned.some((s) => s.tags.includes('state:pending')))
      throw Error('Untracked pending backup; inspect it before creating more');
    if (owned.length > MAX_SNAPSHOTS)
      throw Error(
        'Unexpected backup count; inspect retention before creating more',
      );
    const today = owned.find(
      (s) => s.tags.includes('kind:daily') && day(s.time) === day(now),
    );
    if (kind === 'daily' && today && !force)
      return { kind, snapshotId: today.id, at: today.time, skipped: true };
    await host.reserve();
    const run = { run: randomUUID(), at: now.toISOString(), kind };
    host.writeJournal(run);
    const exported = await host.capture(run);
    run.bytes = exported.bytes;
    host.writeJournal(run);
    await host.reserve(exported.bytes);
    await host.save(run);
    await host.verify();
    const snapshotId = await host.promote(run.run);
    await rotate(host, host.now(), snapshotId);
    const receipt = { ...run, snapshotId };
    await host.complete(receipt);
    return receipt;
  } finally {
    await host.cleanup();
  }
}
