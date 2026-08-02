import {
  SYS_INDEX,
  indexAfter,
  sortedEntriesBySysIndex,
} from '@repo/engine/scene';
import {
  createRefCountedPool,
  generateId as defaultGenerateId,
} from '@repo/shared';
import * as Y from 'yjs';
import { Persistence } from '../persistence/Persistence';
import { LocalWorkspacePreviewRepository } from './local/LocalWorkspacePreviewRepository';
import type { WorkspaceCatalog } from './WorkspaceCatalog';
import {
  decodeProject,
  decodeTeam,
  decodeWorkspace,
  decodeWorkspaceVisit,
  encodeProject,
  encodeTeam,
  encodeWorkspace,
  encodeWorkspaceVisit,
  isWorkspaceLocationAllowed,
  selectRecentWorkspaces,
  type PersistedProject,
  type PersistedTeam,
  type PersistedWorkspace,
  type PersistedWorkspaceVisit,
} from './catalogCodec';
import { WORKSPACE_CATALOG_ROOT_KEYS, workspaceVisitKey } from './catalogKeys';
import type {
  LocalIdentity,
  Project,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceQuery,
  WorkspaceSummary,
  WorkspaceVisit,
} from './types';

const DEFAULT_DATABASE_NAME = 'designer-workspace-catalog-v1';
const IDENTITY_USER_ID = 'userId';
const IDENTITY_CURRENT_TEAM_ID = 'currentTeamId';
const RECORD = 'record';
const VISIT_EVENTS = 'events';
const BOOTSTRAP_CUSTOM_KEY = 'workspace-catalog-bootstrap-v1';
const REMOTE_SYNC_ORIGIN = Symbol('workspace-catalog-remote-sync');
const VISIT_RECONCILE_ORIGIN = Symbol('workspace-catalog-visit-reconcile');
const catalogTabId = globalThis.crypto.randomUUID();
const catalogPool = createRefCountedPool<CatalogResource>();
/**
 * @internal Pool-lifecycle seam. Deliberately absent from the package barrel:
 * refcounted teardown is only observable from inside the adapter, and the
 * focused lifecycle tests need to see it. Mirrors `WorkspaceDoc`'s
 * `__inspect*ForTesting` seams.
 */
const activeResourcesForTests = new Map<string, CatalogResource>();

type CatalogRecord =
  | PersistedTeam
  | PersistedProject
  | PersistedWorkspace
  | PersistedWorkspaceVisit;

interface CatalogRoots {
  identity: Y.Map<unknown>;
  teams: Y.Map<Y.Map<unknown>>;
  projects: Y.Map<Y.Map<unknown>>;
  workspaces: Y.Map<Y.Map<unknown>>;
  visits: Y.Map<Y.Map<unknown>>;
  previews: Y.Map<unknown>;
}

interface CatalogBootstrap {
  userId: string;
  team: PersistedTeam;
}

interface CatalogResource {
  ydoc: Y.Doc;
  persistence: Persistence;
  roots: CatalogRoots;
  listeners: Set<() => void>;
  visitMaxima: Map<string, WorkspaceVisit>;
  generateId: () => string;
  generatePreviewLeaseNamespace: () => string;
  teardown(): Promise<void>;
}

export interface LocalWorkspaceCatalogOptions {
  /** Test/embedding seam; production uses one fixed per-device catalog DB. */
  dbName?: string;
  /** Test/embedding seam for local identity, Team, and preview lease IDs. */
  generateId?: () => string;
  /** Test/embedding seam; production uses a fresh random namespace per facade. */
  generatePreviewLeaseNamespace?: () => string;
}

export async function createLocalWorkspaceCatalog(
  options: LocalWorkspaceCatalogOptions = {},
): Promise<WorkspaceCatalog> {
  const dbName = options.dbName ?? DEFAULT_DATABASE_NAME;
  const resource = await catalogPool.acquire(dbName, () =>
    buildCatalogResource(
      dbName,
      options.generateId ?? defaultGenerateId,
      options.generatePreviewLeaseNamespace ?? createPreviewLeaseNamespace,
    ),
  );
  return buildCatalogFacade(dbName, resource);
}

/** @internal Deliberate adapter lifecycle seam for focused tests only. */
export function inspectLocalWorkspaceCatalogResourcesForTests(
  dbName: string,
): number {
  return activeResourcesForTests.has(dbName) ? 1 : 0;
}

async function buildCatalogResource(
  dbName: string,
  generateId: () => string,
  generatePreviewLeaseNamespace: () => string,
): Promise<CatalogResource> {
  const ydoc = new Y.Doc();
  let persistence: Persistence;
  try {
    persistence = new Persistence(dbName, ydoc);
  } catch (error) {
    ydoc.destroy();
    throw error;
  }

  let sync: CatalogSync | undefined;
  try {
    await persistence.whenSynced();
    const roots = getCatalogRoots(ydoc);
    const bootstrap = await persistence
      .customValues()
      .getOrCreate(BOOTSTRAP_CUSTOM_KEY, () =>
        createBootstrap(generateId, Date.now()),
      );
    sync = createCatalogSync(dbName, ydoc);
    applyBootstrap(ydoc, roots, decodeBootstrap(bootstrap));

    const listeners = new Set<() => void>();
    const visitMaxima = new Map<string, WorkspaceVisit>();
    for (const [key, yVisit] of roots.visits) {
      visitMaxima.set(key, readVisitRegister(yVisit));
    }
    const notify = () => {
      for (const listener of [...listeners]) listener();
    };
    const observedRoots = Object.values(roots);
    observedRoots.forEach((root) => root.observeDeep(notify));
    const reconcileVisits = createVisitReconciler(ydoc, roots.visits, visitMaxima);
    ydoc.on('afterTransaction', reconcileVisits);
    let destroyed = false;

    const resource: CatalogResource = {
      ydoc,
      persistence,
      roots,
      listeners,
      visitMaxima,
      generateId,
      generatePreviewLeaseNamespace,
      async teardown() {
        if (destroyed) return;
        destroyed = true;
        activeResourcesForTests.delete(dbName);
        observedRoots.forEach((root) => root.unobserveDeep(notify));
        ydoc.off('afterTransaction', reconcileVisits);
        listeners.clear();
        sync?.destroy();
        await persistence.destroy();
        ydoc.destroy();
      },
    };
    activeResourcesForTests.set(dbName, resource);
    return resource;
  } catch (error) {
    sync?.destroy();
    await persistence.destroy();
    ydoc.destroy();
    throw error;
  }
}

function getCatalogRoots(ydoc: Y.Doc): CatalogRoots {
  return {
    identity: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.identity),
    teams: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.teams),
    projects: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.projects),
    workspaces: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.workspaces),
    visits: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.visits),
    previews: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.previews),
  };
}

function createBootstrap(
  generateId: () => string,
  at: number,
): CatalogBootstrap {
  const userId = requireGeneratedId(generateId(), 'User') as UserId;
  const teamId = requireGeneratedId(generateId(), 'Team') as TeamId;
  return {
    userId,
    team: encodeTeam({
      id: teamId,
      name: 'Default',
      createdBy: userId,
      createdAt: at,
      updatedAt: at,
    }),
  };
}

function decodeBootstrap(raw: unknown): {
  userId: UserId;
  team: Team;
} {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Invalid local workspace catalog bootstrap');
  }
  const bootstrap = raw as Partial<CatalogBootstrap>;
  const userId = requireGeneratedId(bootstrap.userId ?? '', 'User') as UserId;
  const team = decodeTeam(bootstrap.team);
  // Ownership, not presentation: a Team's NAME is display data a user may
  // change, so pinning it here would make renaming the default Team break
  // every later open.
  if (team.createdBy !== userId) {
    throw new Error('Invalid local workspace catalog bootstrap ownership');
  }
  return { userId, team };
}

function applyBootstrap(
  ydoc: Y.Doc,
  roots: CatalogRoots,
  bootstrap: { userId: UserId; team: Team },
): void {
  ydoc.transact(() => {
    roots.identity.set(IDENTITY_USER_ID, bootstrap.userId);
    roots.identity.set(IDENTITY_CURRENT_TEAM_ID, bootstrap.team.id);
    // Seed once. Opening a catalog must not remove Teams it did not create:
    // this runs on EVERY open, against a document other realms replicate.
    if (!roots.teams.has(bootstrap.team.id)) {
      roots.teams.set(
        bootstrap.team.id,
        createRecordMap(encodeTeam(bootstrap.team), null),
      );
    }
  }, 'workspace-catalog-bootstrap');
}

function buildCatalogFacade(
  dbName: string,
  resource: CatalogResource,
): WorkspaceCatalog {
  const { ydoc, roots } = resource;
  const facadeListeners = new Set<() => void>();
  const dispatch = () => {
    for (const listener of [...facadeListeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[LocalWorkspaceCatalog] subscriber failed', error);
      }
    }
  };
  resource.listeners.add(dispatch);
  let destroyed = false;
  const previews = new LocalWorkspacePreviewRepository({
    ydoc,
    values: resource.persistence.customValues(),
    previews: roots.previews,
    generateId: resource.generateId,
    leaseNamespace: requireGeneratedId(
      resource.generatePreviewLeaseNamespace(),
      'Workspace preview namespace',
    ),
    assertActive: () => assertActive(destroyed),
  });

  const catalog: WorkspaceCatalog = {
    previews,
    async getLocalIdentity() {
      assertActive(destroyed);
      return readIdentity(roots.identity);
    },

    async getCurrentTeam() {
      assertActive(destroyed);
      const teamId = readCurrentTeamId(roots.identity);
      return readRequiredTeam(roots.teams, teamId);
    },

    async listProjects(teamId) {
      assertActive(destroyed);
      return sortedRecords(roots.projects, decodeProject, 'project').filter(
        (project) => project.teamId === teamId && project.trashedAt === null,
      );
    },

    async listWorkspaces(query) {
      assertActive(destroyed);
      return listWorkspaces(roots, query, previews);
    },

    async createProject(input) {
      assertActive(destroyed);
      const name = requireName(input.name);
      requireTeam(roots.teams, input.teamId);
      if (roots.projects.has(input.id)) {
        throw new Error(`Project "${input.id}" already exists`);
      }

      const sortKey = nextSortKey(roots.projects);
      const project: Project = {
        id: input.id,
        teamId: input.teamId,
        name,
        sortKey,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
      const persisted = assertRoundTrips(encodeProject(project), decodeProject);
      ydoc.transact(() => {
        roots.projects.set(project.id, createRecordMap(persisted, sortKey));
      }, catalog);
      return project;
    },

    async createWorkspace(input) {
      assertActive(destroyed);
      const name = requireName(input.name);
      validateLocation(roots, input.location);
      if (roots.workspaces.has(input.id)) {
        throw new Error(`Workspace "${input.id}" already exists`);
      }

      const sortKey = nextSortKey(roots.workspaces);
      const workspace: Workspace = {
        id: input.id,
        name,
        location: input.location,
        sortKey,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
      const persisted = assertRoundTrips(encodeWorkspace(workspace), decodeWorkspace);
      ydoc.transact(() => {
        roots.workspaces.set(workspace.id, createRecordMap(persisted, sortKey));
      }, catalog);
      return workspace;
    },

    async renameWorkspace(input) {
      assertActive(destroyed);
      const name = requireName(input.name);
      const workspace = readMutableWorkspace(roots.workspaces, input.id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        name,
        updatedBy: input.actorId,
        updatedAt: input.at,
      });
    },

    async moveWorkspace(input) {
      assertActive(destroyed);
      validateLocation(roots, input.location);
      const workspace = readMutableWorkspace(roots.workspaces, input.id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        location: input.location,
        updatedBy: input.actorId,
        updatedAt: input.at,
      });
    },

    async trashWorkspace(id, actorId, at) {
      assertActive(destroyed);
      const workspace = readMutableWorkspace(roots.workspaces, id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        updatedBy: actorId,
        updatedAt: at,
        trashedAt: at,
      });
    },

    async recordVisit(workspaceId, userId, at, options) {
      options?.signal?.throwIfAborted();
      assertActive(destroyed);
      readMutableWorkspace(roots.workspaces, workspaceId);
      const visit = { workspaceId, userId, lastOpenedAt: at };
      const key = workspaceVisitKey(userId, workspaceId);
      const yVisit = roots.visits.get(key);
      if (yVisit && readVisitRegister(yVisit).lastOpenedAt >= at) return;
      options?.signal?.throwIfAborted();
      // Remembered so the reconciler can re-assert this observation if a
      // concurrent realm's register replaces ours wholesale (see below).
      resource.visitMaxima.set(key, visit);

      ydoc.transact(() => {
        if (yVisit) {
          const events = readVisitEvents(yVisit);
          events.set(String(at), at);
          compactVisitEvents(events, at);
        } else {
          roots.visits.set(key, createVisitRegister(visit));
        }
      }, catalog);
    },

    subscribe(listener) {
      assertActive(destroyed);
      facadeListeners.add(listener);
      return () => facadeListeners.delete(listener);
    },

    async destroy() {
      if (destroyed) return;
      destroyed = true;
      resource.listeners.delete(dispatch);
      facadeListeners.clear();
      await catalogPool.release(dbName, resource.teardown);
    },
  };

  return catalog;
}

interface CatalogSync {
  destroy(): void;
}

/**
 * Keeps pooled resources in different tabs converged. Same-realm callers share
 * one resource through `catalogPool`, so they do not need a second transport.
 */
function createCatalogSync(dbName: string, ydoc: Y.Doc): CatalogSync {
  let destroyed = false;

  const receive = (update: Uint8Array) => {
    if (!destroyed) Y.applyUpdate(ydoc, update, REMOTE_SYNC_ORIGIN);
  };

  let channel: BroadcastChannel | undefined;
  try {
    channel =
      typeof BroadcastChannel === 'undefined'
        ? undefined
        : new BroadcastChannel(`workspace-catalog:${dbName}`);
  } catch {
    channel = undefined;
  }
  if (channel) {
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const message = event.data as
        | { tabId?: unknown; update?: unknown }
        | undefined;
      if (
        message?.tabId !== catalogTabId &&
        message?.update instanceof Uint8Array
      ) {
        receive(message.update);
      }
    };
  }

  const publish = (update: Uint8Array, origin: unknown) => {
    if (destroyed || origin === REMOTE_SYNC_ORIGIN) return;
    channel?.postMessage({ tabId: catalogTabId, update });
  };
  ydoc.on('update', publish);

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ydoc.off('update', publish);
      channel?.close();
    },
  };
}

async function listWorkspaces(
  roots: CatalogRoots,
  query: WorkspaceQuery,
  previews: LocalWorkspacePreviewRepository,
): Promise<WorkspaceSummary[]> {
  const workspaces = sortedRecords(roots.workspaces, decodeWorkspace, 'workspace');
  let summaries: WorkspaceSummary[];
  if (query.kind === 'recent') {
    const visits = [...roots.visits.values()].map((value) =>
      readVisitRegister(value),
    );
    summaries = selectRecentWorkspaces(workspaces, visits, query);
  } else {
    summaries = workspaces
      .filter((workspace) => {
        if (
          workspace.trashedAt !== null ||
          workspace.location.teamId !== query.teamId
        ) {
          return false;
        }
        if (query.kind === 'drafts') {
          return (
            workspace.location.kind === 'draft' &&
            workspace.location.ownerId === query.userId
          );
        }
        return (
          workspace.location.kind === 'project' &&
          workspace.location.projectId === query.projectId
        );
      })
      .map((workspace) => ({ ...workspace, lastOpenedAt: null, thumbnail: null }));
  }

  // One read for the whole collection: the manifest is the authority for a
  // workspace's preview reference, and resolving it per card would issue a
  // transaction per row.
  const manifests = await previews.getManifests(
    summaries.map((workspace) => workspace.id),
    Date.now(),
  );
  return summaries.map((workspace, index) => ({
    ...workspace,
    thumbnail: manifests[index]?.reference ?? null,
  }));
}

function createPreviewLeaseNamespace(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * A visit is an identity plus a GROW-ONLY set of observed timestamps.
 *
 * Yjs resolves concurrent writes to one key by client id, not by value, so a
 * plain last-opened register loses the later visit roughly half the time when
 * two tabs record one. Taking the maximum over a grow-only set makes the merge
 * a join: it cannot regress, which is why nothing has to reconcile it
 * afterwards. Compaction only ever drops entries strictly below a value that is
 * itself in the set, so it preserves the maximum under merge too.
 */
function createVisitRegister(visit: WorkspaceVisit): Y.Map<unknown> {
  const yVisit = new Y.Map<unknown>();
  const events = new Y.Map<number>();
  events.set(String(visit.lastOpenedAt), visit.lastOpenedAt);
  yVisit.set(RECORD, encodeWorkspaceVisit(visit));
  yVisit.set(VISIT_EVENTS, events);
  return yVisit;
}

function readVisitEvents(yVisit: Y.Map<unknown>): Y.Map<number> {
  const events = yVisit.get(VISIT_EVENTS);
  if (!(events instanceof Y.Map)) {
    throw new Error('Invalid workspace visit max register');
  }
  return events as Y.Map<number>;
}

function readVisitRegister(yVisit: Y.Map<unknown>): WorkspaceVisit {
  const record = decodeWorkspaceVisit(readRecord(yVisit));
  let lastOpenedAt = -1;
  for (const at of readVisitEvents(yVisit).values()) {
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) {
      throw new Error('Invalid workspace visit timestamp');
    }
    if (at > lastOpenedAt) lastOpenedAt = at;
  }
  if (lastOpenedAt < 0) throw new Error('Workspace visit register is empty');
  return { ...record, lastOpenedAt };
}

/**
 * Re-assert local observations after a remote merge.
 *
 * The timestamps INSIDE one register are a grow-only set, so merging them is a
 * join and cannot regress. The register itself, however, is created with a
 * plain `Y.Map.set` of a fresh container: two realms recording a workspace's
 * FIRST visit concurrently each create one, Yjs keeps a single winner by client
 * id, and the loser's timestamps disappear with its container. Replaying what
 * this realm observed restores them.
 */
function createVisitReconciler(
  ydoc: Y.Doc,
  visits: Y.Map<Y.Map<unknown>>,
  visitMaxima: Map<string, WorkspaceVisit>,
): (transaction: Y.Transaction) => void {
  return (transaction) => {
    if (transaction.origin !== REMOTE_SYNC_ORIGIN) return;
    for (const [key, localMaximum] of visitMaxima) {
      const current = visits.get(key);
      if (!current) continue;
      mergeVisitIntoRegister(ydoc, current, localMaximum);
      visitMaxima.set(key, readVisitRegister(current));
    }
  };
}

function mergeVisitIntoRegister(
  ydoc: Y.Doc,
  target: Y.Map<unknown>,
  candidate: WorkspaceVisit,
): void {
  const targetVisit = readVisitRegister(target);
  if (
    targetVisit.userId !== candidate.userId ||
    targetVisit.workspaceId !== candidate.workspaceId
  ) {
    throw new Error('Conflicting workspace visit register identities');
  }
  if (candidate.lastOpenedAt <= targetVisit.lastOpenedAt) return;
  ydoc.transact(() => {
    const events = readVisitEvents(target);
    events.set(String(candidate.lastOpenedAt), candidate.lastOpenedAt);
    compactVisitEvents(events, candidate.lastOpenedAt);
  }, VISIT_RECONCILE_ORIGIN);
}

function compactVisitEvents(events: Y.Map<number>, maximum: number): void {
  for (const [key, at] of events) {
    if (at < maximum) events.delete(key);
  }
}

function validateLocation(
  roots: CatalogRoots,
  location: WorkspaceLocation,
): void {
  requireTeam(roots.teams, location.teamId);
  if (location.kind === 'draft') return;
  const projectMap = roots.projects.get(location.projectId);
  const project = projectMap
    ? decodeProject(readRecord(projectMap))
    : undefined;
  if (!isWorkspaceLocationAllowed(location, project)) {
    throw new Error(
      `Project "${location.projectId}" is not a live Project in Team "${location.teamId}"`,
    );
  }
}

function readIdentity(identity: Y.Map<unknown>): LocalIdentity {
  const value = identity.get(IDENTITY_USER_ID);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Local workspace catalog identity is missing');
  }
  return { userId: value as UserId };
}

function readCurrentTeamId(identity: Y.Map<unknown>): TeamId {
  const value = identity.get(IDENTITY_CURRENT_TEAM_ID);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Local workspace catalog current Team is missing');
  }
  return value as TeamId;
}

function requireTeam(teams: Y.Map<Y.Map<unknown>>, id: TeamId): void {
  readRequiredTeam(teams, id);
}

function readRequiredTeam(teams: Y.Map<Y.Map<unknown>>, id: TeamId): Team {
  const yTeam = teams.get(id);
  if (!yTeam) throw new Error(`Team "${id}" does not exist`);
  return decodeTeam(readRecord(yTeam));
}

function readMutableWorkspace(
  workspaces: Y.Map<Y.Map<unknown>>,
  id: WorkspaceId,
): Workspace {
  const yWorkspace = workspaces.get(id);
  if (!yWorkspace) throw new Error(`Workspace "${id}" does not exist`);
  const workspace = decodeWorkspace(readRecord(yWorkspace));
  if (workspace.trashedAt !== null) {
    throw new Error(`Workspace "${id}" is trashed`);
  }
  return workspace;
}

function writeWorkspace(
  ydoc: Y.Doc,
  origin: unknown,
  workspaces: Y.Map<Y.Map<unknown>>,
  workspace: Workspace,
): void {
  const persisted = assertRoundTrips(encodeWorkspace(workspace), decodeWorkspace);
  const replacement = createRecordMap(persisted, workspace.sortKey);
  ydoc.transact(() => {
    workspaces.set(workspace.id, replacement);
  }, origin);
}

function createRecordMap(
  record: CatalogRecord,
  sortKey: string | null,
): Y.Map<unknown> {
  const yMap = new Y.Map<unknown>();
  yMap.set(RECORD, record);
  if (sortKey !== null) yMap.set(SYS_INDEX, sortKey);
  return yMap;
}

function readRecord(yMap: Y.Map<unknown>): unknown {
  return yMap.get(RECORD);
}

/**
 * Decode an ordered collection, skipping records this build cannot read.
 *
 * A single record written by a newer build — or corrupted — must not make every
 * collection screen unusable. Reads that address ONE record
 * (`readMutableWorkspace`, `readRequiredTeam`) stay strict and still throw: a
 * caller asking for a specific workspace has to hear that it is unreadable.
 */
function sortedRecords<T>(
  records: Y.Map<Y.Map<unknown>>,
  decode: (raw: unknown) => T,
  kind: string,
): T[] {
  const decoded: T[] = [];
  for (const [key, yMap] of sortedEntriesBySysIndex(records)) {
    try {
      decoded.push(decode(readRecord(yMap)));
    } catch (error) {
      console.warn(
        `[LocalWorkspaceCatalog] skipping unreadable ${kind} "${key}"`,
        error,
      );
    }
  }
  return decoded;
}

function nextSortKey(records: Y.Map<Y.Map<unknown>>): string {
  const sorted = sortedEntriesBySysIndex(records);
  const last = sorted.at(-1);
  const previous = last
    ? ((last[1].get(SYS_INDEX) as string | undefined) ?? null)
    : null;
  return indexAfter(previous);
}

function requireName(value: string): string {
  const name = value.trim();
  if (name.length === 0) throw new Error('Name must not be empty');
  return name;
}

function requireGeneratedId(value: string, kind: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${kind} ID generator returned an empty value`);
  }
  return value;
}

/**
 * Refuse to persist a record this build could not read back.
 *
 * A writer that emits something the decoder rejects would leave a row every
 * later read has to skip, so the contradiction is caught at the write.
 */
function assertRoundTrips<T>(persisted: T, decode: (raw: unknown) => unknown): T {
  decode(persisted);
  return persisted;
}

function assertActive(destroyed: boolean): void {
  if (destroyed) throw new Error('Local workspace catalog is destroyed');
}
