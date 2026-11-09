/** This tag scopes every destructive operation to this backup owner. */
export const MANAGED_TAG = 'crystal-backup-v1';
export const RETENTION_DAYS = 7;
export const MAX_SNAPSHOTS = RETENTION_DAYS * 2;
const DAY = 86_400_000;
export function managedSnapshots(snapshots, now) {
  if (!Array.isArray(snapshots) || !Number.isFinite(now.getTime()))
    throw new Error('Invalid backup inventory or clock');
  const ids = new Set();
  return snapshots.filter((snapshot) => {
    if (!Array.isArray(snapshot?.tags) || !snapshot.tags.includes(MANAGED_TAG))
      return false;
    const kinds = snapshot.tags.filter((tag) => tag.startsWith('kind:'));
    const states = snapshot.tags.filter((tag) => tag.startsWith('state:'));
    const time = new Date(snapshot.time).getTime();
    if (
      !/^[a-f0-9]{64}$/.test(snapshot.id) ||
      ids.has(snapshot.id) ||
      kinds.length !== 1 ||
      !['kind:daily', 'kind:predeploy'].includes(kinds[0]) ||
      states.length !== 1 ||
      !['state:healthy', 'state:pending'].includes(states[0]) ||
      !Number.isFinite(time) ||
      time > now.getTime()
    )
      throw new Error('Invalid managed backup metadata; refusing retention');
    ids.add(snapshot.id);
    return true;
  });
}
export function selectRetention(snapshots, { now, preferredId }) {
  const managed = managedSnapshots(snapshots, now);
  const start =
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
    (RETENTION_DAYS - 1) * DAY;
  const selected = new Map();
  // Ascending time/id makes equal-time selection deterministic.
  const ordered = [...managed].sort(
    (a, b) => new Date(a.time) - new Date(b.time) || a.id.localeCompare(b.id),
  );
  for (const snapshot of ordered) {
    if (
      !snapshot.tags.includes('state:healthy') ||
      new Date(snapshot.time).getTime() < start
    )
      continue;
    const kind = snapshot.tags.find((tag) => tag.startsWith('kind:'));
    selected.set(
      `${kind}/${new Date(snapshot.time).toISOString().slice(0, 10)}`,
      snapshot,
    );
  }
  if (preferredId) {
    const preferred = ordered.find(
      (snapshot) =>
        snapshot.id === preferredId && snapshot.tags.includes('state:healthy'),
    );
    if (!preferred || new Date(preferred.time).getTime() < start)
      throw Error('Verified replacement is not eligible for retention');
    const kind = preferred.tags.find((tag) => tag.startsWith('kind:'));
    selected.set(
      `${kind}/${new Date(preferred.time).toISOString().slice(0, 10)}`,
      preferred,
    );
  }
  const keep = [...selected.values()];
  const keptIds = new Set(keep.map((snapshot) => snapshot.id));
  return {
    keep,
    forget: ordered.filter((snapshot) => !keptIds.has(snapshot.id)),
  };
}
