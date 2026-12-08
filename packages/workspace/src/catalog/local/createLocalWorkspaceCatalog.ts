import { validateCatalogRecovery } from './catalogRecovery';
import * as Y from 'yjs';
import {
  registerLocalWorkspaceCatalogBinding,
  getLocalWorkspaceCatalogBinding,
} from './catalogBinding';
import {
  decodeProject,
  decodeTeam,
  decodeWorkspace,
  encodeProject,
  encodeWorkspace,
} from '../catalogCodec';
import { workspaceVisitKey } from '../catalogKeys';
import type { WorkspaceCatalog } from '../WorkspaceCatalog';
import { LocalWorkspacePreviewRepository } from './LocalWorkspacePreviewRepository';
import { LocalPagePreviewRepository } from './LocalPagePreviewRepository';
import { readCurrentTeamId, readIdentity } from './catalogBootstrap';
import {
  acquireCatalogResource,
  type LocalWorkspaceCatalogOptions,
} from './catalogResource';
import {
  createRecordMap,
  listWorkspaces,
  nextSortKey,
  readMutableWorkspace,
  readRequiredTeam,
  requireTeam,
  sortedRecords,
  writeWorkspace,
} from './catalogRecords';
import { recordVisit, readVisitRegister } from './catalogVisits';
import {
  assertActive,
  assertRoundTrips,
  requireGeneratedId,
  requireName,
  validateLocation,
} from './catalogValidation';
import type { Project, TeamSummary, Workspace } from '../types';

export type { LocalWorkspaceCatalogOptions } from './catalogResource';
export { inspectLocalWorkspaceCatalogResourcesForTests } from './catalogResource';

export async function createLocalWorkspaceCatalog(
  options: LocalWorkspaceCatalogOptions = {},
): Promise<WorkspaceCatalog> {
  if (options.acquireDocument && !options.storage)
    throw new Error('A native document lease requires native catalog storage');
  if (options.origin && !options.storage)
    throw new Error('Native catalog origin requires native storage');
  const resource = await acquireCatalogResource(options);
  const catalog = buildCatalogFacade(resource);
  if (options.storage) {
    // A joining facade releases its redundant native lease. Imports must use
    // the shared resource's retained lease, just like catalog persistence.
    if (!resource.storage) {
      await catalog.destroy();
      throw new Error('Native catalog storage is unavailable');
    }
    if (
      options.origin &&
      options.origin.libraryId !== options.storage.libraryId
    ) {
      await catalog.destroy();
      throw new Error('Catalog origin does not match its storage');
    }
    registerLocalWorkspaceCatalogBinding(catalog, {
      values: resource.values,
      acquireDocument: options.acquireDocument,
      flush: () => resource.persistence.flush(),
      getSnapshot: () => resource.persistence.getSnapshot(),
      subscribe: (listener) => resource.persistence.subscribe(listener),
      validateRecovery: async (update, bootstrap) => {
        await catalog.getLocalIdentity();
        if (JSON.stringify(resource.bootstrap) !== JSON.stringify(bootstrap))
          throw Error('Recovery belongs to a different library bootstrap');
        return validateCatalogRecovery(resource.ydoc, update);
      },
      restoreRecovery: async (update, bootstrap) => {
        await getLocalWorkspaceCatalogBinding(catalog)!.validateRecovery(
          update,
          bootstrap,
        );
        Y.applyUpdate(resource.ydoc, update);
        await resource.persistence.flush();
      },
      captureRecovery: async () => ({
        update: Y.encodeStateAsUpdate(resource.ydoc),
        bootstrap: structuredClone(resource.bootstrap),
      }),
      trash: {
        async list() {
          await catalog.getLocalIdentity();
          return sortedRecords(
            resource.roots.workspaces,
            decodeWorkspace,
            'workspace',
          ).filter((workspace) => workspace.trashedAt !== null);
        },
        async restore(id, actorId, at) {
          await catalog.getLocalIdentity();
          const current = resource.roots.workspaces.get(id);
          if (!current) throw new Error('This local file is unavailable');
          const workspace = decodeWorkspace(current.get('record'));
          if (workspace.trashedAt !== null) {
            const status = resource.persistence.getSnapshot();
            if (status.phase === 'blocked')
              throw status.error ?? new Error('Local storage is busy');
            validateLocation(resource.roots, workspace.location);
            writeWorkspace(resource.ydoc, catalog, resource.roots.workspaces, {
              ...workspace,
              trashedAt: null,
              updatedBy: actorId,
              updatedAt: at,
            });
          }
          await resource.flushRemote();
        },
      },
      storage: resource.storage,
      origin: options.origin,
    });
  }
  return catalog;
}

function buildCatalogFacade(
  resource: Awaited<ReturnType<typeof acquireCatalogResource>>,
): WorkspaceCatalog {
  const { ydoc, roots } = resource;
  const assertWritable = () => {
    assertActive(destroyed);
    const status = resource.persistence.getSnapshot();
    if (status.phase === 'blocked')
      throw status.error ?? new Error('Local storage is busy');
  };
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
    values: resource.values,
    previews: roots.previews,
    generateId: resource.generateId,
    leaseNamespace: requireGeneratedId(
      resource.generatePreviewLeaseNamespace(),
      'Workspace preview namespace',
    ),
    assertActive: () => assertActive(destroyed),
  });
  const pagePreviews = new LocalPagePreviewRepository({
    ydoc,
    values: resource.values,
    previews: roots.previews,
    generateToken: () => globalThis.crypto.randomUUID(),
    assertActive: () => assertActive(destroyed),
  });

  const catalog: WorkspaceCatalog = {
    previews,
    pagePreviews,
    async getLocalIdentity() {
      assertActive(destroyed);
      return readIdentity(roots.identity);
    },

    async listTeams() {
      assertActive(destroyed);
      return sortedRecords(roots.teams, decodeTeam, 'team').map(
        (team): TeamSummary => ({
          ...team,
          description: null,
          avatar: null,
          authority: 'local',
          role: null,
          contentAccess: null,
          capabilities: null,
        }),
      );
    },

    async setCurrentTeam(id) {
      assertWritable();
      if (id !== null) requireTeam(roots.teams, id);
      ydoc.transact(() => roots.identity.set('currentTeamId', id), catalog);
      await resource.flushRemote();
    },

    async getWorkspace(id) {
      assertActive(destroyed);
      const record = roots.workspaces.get(id);
      if (!record) return null;
      const workspace = decodeWorkspace(record.get('record'));
      if (workspace.trashedAt !== null) return null;
      const [manifest] = await previews.getManifests([id], Date.now());
      const userId = readIdentity(roots.identity).userId;
      const visit = roots.visits.get(workspaceVisitKey(userId, id));
      return {
        ...workspace,
        lastOpenedAt: visit ? readVisitRegister(visit).lastOpenedAt : null,
        thumbnail: manifest?.reference ?? null,
      };
    },

    async getCurrentTeam() {
      assertActive(destroyed);
      const teamId = readCurrentTeamId(roots.identity);
      return teamId === null ? null : readRequiredTeam(roots.teams, teamId);
    },

    async listProjects(teamId) {
      assertActive(destroyed);
      return sortedRecords(roots.projects, decodeProject, 'project').filter(
        (project) => project.teamId === teamId && project.trashedAt === null,
      );
    },

    async listWorkspaces(query) {
      assertActive(destroyed);
      return listWorkspaces(
        roots,
        query,
        previews,
        readVisitRegister,
        readIdentity(roots.identity).userId,
      );
    },

    async createProject(input) {
      assertWritable();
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
      await resource.flushRemote();
      return project;
    },

    async createWorkspace(input) {
      assertWritable();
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
      const persisted = assertRoundTrips(
        encodeWorkspace(workspace),
        decodeWorkspace,
      );
      ydoc.transact(() => {
        roots.workspaces.set(workspace.id, createRecordMap(persisted, sortKey));
      }, catalog);
      await resource.flushRemote();
      return workspace;
    },

    async renameWorkspace(input) {
      assertWritable();
      const name = requireName(input.name);
      const workspace = readMutableWorkspace(roots.workspaces, input.id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        name,
        updatedBy: input.actorId,
        updatedAt: input.at,
      });
      await resource.flushRemote();
    },

    async moveWorkspace(input) {
      assertWritable();
      validateLocation(roots, input.location);
      const workspace = readMutableWorkspace(roots.workspaces, input.id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        location: input.location,
        updatedBy: input.actorId,
        updatedAt: input.at,
      });
      await resource.flushRemote();
    },

    async trashWorkspace(id, actorId, at) {
      assertWritable();
      const workspace = readMutableWorkspace(roots.workspaces, id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        updatedBy: actorId,
        updatedAt: at,
        trashedAt: at,
      });
      await resource.flushRemote();
    },

    async recordVisit(workspaceId, userId, at, options) {
      options?.signal?.throwIfAborted();
      assertActive(destroyed);
      readMutableWorkspace(roots.workspaces, workspaceId);
      recordVisit(
        ydoc,
        catalog,
        roots.visits,
        resource.visitMaxima,
        workspaceId,
        userId,
        at,
        () => options?.signal?.throwIfAborted(),
      );
      await resource.flushRemote();
    },

    subscribe(listener) {
      assertActive(destroyed);
      facadeListeners.add(listener);
      return () => facadeListeners.delete(listener);
    },

    async destroy() {
      destroyed = true;
      resource.listeners.delete(dispatch);
      facadeListeners.clear();
      await resource.release();
    },
  };

  return catalog;
}
