import { IDBFactory } from 'fake-indexeddb';
import { transferableAbortController } from 'node:util';
import { vi } from 'vitest';
import {
  projectRecordSchema,
  resourceSharingSnapshotSchema,
  workspaceRecordSchema,
  workspaceSummarySchema,
  type CaptureResult,
  type WorkspaceRecord,
} from '@repo/api-contracts';
import { claimImportHandoff } from '@repo/workspace/operations';
import type { WorkspaceCatalog, WorkspaceLocation } from '@repo/workspace';
import {
  hostedWorkspaceCacheKey,
  createWorkspace,
  createHostedCatalogScope,
  createHostedCatalogApi,
  createResourceLinkContext,
} from '@/features/workspace-catalog';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { env } from '@/env';

/** External server fixture for explicit NEW owned resources. Never aliases another cache or producer. */
export function hostedCreatedWorkspaceFixture(
  session: BrowserAuthSession,
  parent: Extract<WorkspaceLocation, { kind: 'project' }>,
) {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
  const principal = session.getSnapshot();
  if (principal.status !== 'authenticated')
    throw new Error('Fixture needs its actual authenticated session');
  const records = new Map<string, WorkspaceRecord>();
  const expectedCreates = new Set<string>();
  const created = new Set<string>();
  const cacheKeys = new Map<string, string>();
  const requests: Request[] = [];
  let capture:
    | { url: string; respond(request: Request): Promise<CaptureResult> }
    | undefined;
  let canCreateChild = true;
  let parentRead: (() => Promise<void>) | undefined;
  let createResponse: (() => Promise<void>) | undefined;
  const capabilities = {
    canView: true,
    canEdit: true,
    canCreateChild: false,
    canManageAccess: true,
    canTransfer: true,
    canTrash: true,
    canRestore: false,
    canExport: true,
  };
  const record = (id: string) =>
    workspaceRecordSchema.parse({
      id,
      name: 'Untitled',
      location: parent,
      sortKey: 'a0',
      fileAccess: 'project-default',
      revision: 1,
      createdBy: principal.principal.userId,
      updatedBy: principal.principal.userId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      capabilities,
    });
  const denied = () =>
    Response.json(
      {
        json: {
          defined: false,
          code: 'FORBIDDEN',
          status: 403,
          message: 'Fixture resource denied',
        },
      },
      { status: 403 },
    );
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const current = session.getSnapshot();
    if (
      current.status !== 'authenticated' ||
      current.principal.userId !== principal.principal.userId ||
      current.principal.sessionId !== principal.principal.sessionId
    )
      return denied();
    if (
      new URL(request.url).origin !== new URL(env.VITE_API_URL).origin ||
      request.headers.get('x-crystal-csrf') !==
        session.requireRequestAuthorization().credential
    )
      return denied();
    const path = new URL(request.url).pathname;
    if (path === '/rpc/catalog/events')
      return new Promise<Response>((_resolve, reject) => {
        if (request.signal.aborted)
          reject(new DOMException('Aborted', 'AbortError'));
        else
          request.signal.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
      });
    const body = await request
      .clone()
      .json()
      .catch(() => null);
    const inputBody = body?.json;
    if (path === '/rpc/capture/renderWebLayers')
      return capture && inputBody?.url === capture.url
        ? Response.json({ json: await capture.respond(request) })
        : denied();
    if (
      path === '/rpc/catalog/projects/get' &&
      inputBody?.projectId === parent.projectId
    ) {
      await parentRead?.();
      return Response.json({
        json: projectRecordSchema.parse({
          id: parent.projectId,
          teamId: parent.teamId,
          name: 'Hosted project',
          description: null,
          sortKey: 'a0',
          teamAccess: 'inherit',
          revision: 1,
          createdBy: principal.principal.userId,
          updatedBy: principal.principal.userId,
          createdAt: 1,
          updatedAt: 1,
          trashedAt: null,
          capabilities: { ...capabilities, canCreateChild },
        }),
      });
    }
    if (path === '/rpc/catalog/workspaces/create') {
      const id = inputBody?.id;
      if (
        typeof id !== 'string' ||
        !expectedCreates.has(id) ||
        created.has(id) ||
        inputBody?.location?.kind !== 'project' ||
        inputBody.location.projectId !== parent.projectId
      )
        return denied();
      records.set(id, record(id));
      created.add(id);
      cacheKeys.set(
        id,
        hostedWorkspaceCacheKey(
          runtime.links.capture({ kind: 'workspace', id }),
        ),
      );
      await createResponse?.();
      return Response.json({ json: records.get(id) });
    }
    if (path === '/rpc/catalog/workspaces/get') {
      const metadata = records.get(inputBody?.workspaceId);
      return metadata
        ? Response.json({
            json: workspaceSummarySchema.parse({
              ...metadata,
              lastOpenedAt: null,
              thumbnail: null,
            }),
          })
        : denied();
    }
    if (path === '/rpc/sharing/inspect') {
      const resource = inputBody?.resource;
      if (resource?.kind !== 'workspace' || !records.has(resource.id))
        return denied();
      const sharing = resourceSharingSnapshotSchema.parse({
        access: {
          resource,
          capabilities,
          sources: [{ kind: 'owner', resource, level: 'edit' }],
          authorizationVersion: 'fixture-current-resource-v1',
        },
        grants: [],
        invitations: [],
        link: null,
        administratorAccess: null,
      });
      return Response.json({ json: sharing });
    }
    return new Response(null, { status: 503 });
  };
  vi.stubGlobal('fetch', fetch);
  const scope = createHostedCatalogScope({
    baseUrl: env.VITE_API_URL,
    session,
    fetch: (request) => fetch(request),
  });
  const runtime = {
    scope,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
    version: 2 as const,
  };
  return {
    runtime,
    requests,
    respondToCapture(
      url: string,
      respond: (request: Request) => Promise<CaptureResult>,
    ) {
      capture = { url, respond };
    },
    waitForCreateResponse(read: () => Promise<void>) {
      createResponse = read;
    },
    waitForParentRead(read: () => Promise<void>) {
      parentRead = read;
    },
    setParentCreationAllowed(value: boolean) {
      canCreateChild = value;
    },
    expectCreate(id: string) {
      expectedCreates.add(id);
    },
    knownRemote(id: string) {
      records.set(id, record(id));
    },
    async create(id: string, catalog: WorkspaceCatalog) {
      expectedCreates.add(id);
      return createWorkspace({
        catalog,
        location: parent,
        hosted: {
          runtime,
          origin: runtime.links.capture({
            kind: 'project',
            id: parent.projectId,
          }),
        },
        generateId: () => id,
      });
    },
    destroy() {
      for (const [id, cacheKey] of cacheKeys) claimImportHandoff(id, cacheKey);
      scope.destroy();
    },
  };
}
