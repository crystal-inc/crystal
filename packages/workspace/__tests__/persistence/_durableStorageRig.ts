import type { WorkspaceJournal } from '../../src/persistence/types';
import type { VersionedKeyedValueStore } from '../../src/persistence/KeyedValueStore';
import { createVersionedKeyedValueStore } from '../../src/persistence/KeyedValueStore';
import { createJournalWorkspaceStorage } from '../../src/persistence/createJournalWorkspaceStorage';
import type {
  WorkspaceReservation,
  WorkspaceReservationState,
} from '../../src/persistence/WorkspaceStorageNamespace';
export function durableStorageRig(libraryId: string) {
  let clock = 0n;
  const streams = new Map<string, Uint8Array[]>([['catalog', []]]);
  const receipts = new Map<
    string,
    Awaited<ReturnType<WorkspaceJournal['append']>>
  >();
  const entries = new Map<string, { version: string; value: Uint8Array }>();
  const reservations = new Map<
    string,
    { reservation: WorkspaceReservation; state: WorkspaceReservationState }
  >();
  const versionedValues: VersionedKeyedValueStore = {
    async getMany(keys) {
      return keys.map((key) => {
        const found = entries.get(key);
        return found
          ? { version: found.version, value: found.value.slice() }
          : { version: null, value: undefined };
      });
    },
    async compareExchange(key, expectedVersion, value) {
      const current = entries.get(key);
      if ((current?.version ?? null) !== expectedVersion)
        return { applied: false, version: current?.version ?? null };
      const version = String(++clock);
      if (value === undefined) entries.delete(key);
      else entries.set(key, { version, value: value.slice() });
      return { applied: true, version: value === undefined ? null : version };
    },
  };
  const rig: { beforeAppend?: () => Promise<void> } = {};
  const journal: WorkspaceJournal = {
    async load(stream) {
      const updates = streams.get(stream);
      if (!updates) throw new Error('Missing stream');
      return {
        checkpoint: null,
        updates: updates.map((update) => update.slice()),
        sequence: String(clock),
      };
    },
    async append(input) {
      await rig.beforeAppend?.();
      const old = receipts.get(input.operationId);
      if (old) return old;
      const updates = streams.get(input.streamId);
      if (!updates) throw new Error('Missing stream');
      updates.push(input.update.slice());
      const receipt = {
        libraryId,
        workspaceId: input.streamId === 'catalog' ? null : input.streamId,
        operationId: input.operationId,
        sequence: String(++clock),
      };
      receipts.set(input.operationId, receipt);
      return receipt;
    },
    async publishMigration(input) {
      const prior = receipts.get(input.operationId);
      if (prior) return prior;
      if (input.expectedSequence !== String(clock))
        throw new Error('MIGRATION_CONFLICT');
      return journal.append(input);
    },
    async checkpoint() {
      throw new Error('Not used by this rig');
    },
    async resolveReceipt(id) {
      return receipts.get(id) ?? null;
    },
    async flush() {},
  };
  function own(reservation: WorkspaceReservation) {
    const found = reservations.get(reservation.workspaceId);
    if (!found || found.reservation.token !== reservation.token)
      throw new Error('Foreign reservation');
    return found;
  }
  const storage = createJournalWorkspaceStorage({
    libraryId,
    journal,
    async reserve(workspaceId, attemptId) {
      const old = reservations.get(workspaceId);
      if (old) {
        if (old.reservation.attemptId !== attemptId)
          throw new Error('Already reserved');
        return old.reservation;
      }
      if (streams.has(workspaceId)) throw new Error('Already exists');
      const reservation = {
        libraryId,
        workspaceId,
        attemptId,
        token: crypto.randomUUID(),
      };
      reservations.set(workspaceId, { reservation, state: 'reserved' });
      streams.set(workspaceId, []);
      return reservation;
    },
    async inspect(reservation) {
      return own(reservation).state;
    },
    async restartReserved(reservation) {
      if (own(reservation).state !== 'reserved')
        throw new Error('Published stream');
      streams.set(reservation.workspaceId, []);
    },
    async markPopulated(reservation) {
      own(reservation).state = 'populated';
    },
    async markPublished(reservation) {
      own(reservation).state = 'published';
    },
    async releaseOwned(reservation) {
      const found = own(reservation);
      if (found.state !== 'reserved') return;
      streams.delete(reservation.workspaceId);
      reservations.delete(reservation.workspaceId);
    },
  });
  return Object.assign(rig, {
    storage,
    journal,
    versionedValues,
    values: createVersionedKeyedValueStore(versionedValues),
  });
}
