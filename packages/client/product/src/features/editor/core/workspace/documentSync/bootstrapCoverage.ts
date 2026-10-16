import * as Y from 'yjs';

/**
 * Above this size the struct walk itself costs about what the full check
 * costs, and such an update means the local copy has little the server lacks.
 */
const MAX_WALKED_UPDATE_BYTES = 1024 * 1024;

/**
 * A sufficient condition, read from the update alone, for "local state plus
 * `update` integrates every struct the server's state vector names".
 *
 * Every client's structs in `update` must form one contiguous run that starts
 * no later than the local clock, and the run's end (or the local clock) must
 * reach the server's clock. The union then holds each client's structs from 0
 * to that coverage, so every origin a server struct refers to is present and
 * nothing is left pending. `false` only means "not shown here": the caller
 * keeps its exact check for that case.
 */
export function updateCoversServerStateVector(
  localStateVector: ReadonlyMap<number, number>,
  update: Uint8Array,
  serverStateVector: ReadonlyMap<number, number>,
): boolean {
  if (update.byteLength > MAX_WALKED_UPDATE_BYTES) return false;
  const coverage = new Map(localStateVector);
  let client: number | null = null;
  let clock = 0;
  for (const struct of Y.decodeUpdate(update).structs) {
    if (struct instanceof Y.Skip) return false;
    const { client: next, clock: start } = struct.id;
    if (next !== client) {
      if (client !== null) coverage.set(client, clock);
      client = next;
      const local = localStateVector.get(next) ?? 0;
      if (start > local) return false;
      clock = Math.max(local, start + struct.length);
      continue;
    }
    // One client's structs arrive in clock order: overlap with what is
    // already covered is harmless, a gap is not.
    if (start > clock) return false;
    clock = Math.max(clock, start + struct.length);
  }
  if (client !== null) coverage.set(client, clock);
  for (const [id, serverClock] of serverStateVector)
    if ((coverage.get(id) ?? 0) < serverClock) return false;
  return true;
}
