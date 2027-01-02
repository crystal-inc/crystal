import { hostedCreatedWorkspaceFixture } from '../../workspace-catalog/_hostedCreatedWorkspace';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { describe, expect, it, vi } from 'vitest';
import type { CaptureResult, WebImportLayerTree } from '@repo/api-contracts';
import { WorkspaceDoc } from '@repo/workspace';
import {
  fileNameFromUrl,
  pageNameFromUrl,
  importWebPage,
  normalizeImportUrl,
  UnresolvablePageError,
} from '@/features/web-import/core/importWebPage';
import { importJob } from '@/features/import-jobs/core/importJobs';
import type { CapturedPageSource } from '@/features/web-import/background/convertCapturedPage';
import { fakeDocuments } from '../../import-jobs/_fakeDocuments';
import { sampleTree } from '@repo/workspace/web-import/testing';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

function captureResult(
  layerTree: WebImportLayerTree,
  warnings: CaptureResult['warnings'] = [],
): CapturedPageSource {
  return {
    kind: 'capture',
    capture: {
      layerTree,
      warnings,
    },
  };
}

describe('normalizeImportUrl', () => {
  it('prepends https:// to a bare host', () => {
    expect(normalizeImportUrl('stripe.com')).toBe('https://stripe.com');
    expect(normalizeImportUrl('sub.example.co.uk/path?q=1')).toBe(
      'https://sub.example.co.uk/path?q=1',
    );
  });
  it('keeps an explicit scheme as-is', () => {
    expect(normalizeImportUrl('https://stripe.com')).toBe('https://stripe.com');
    expect(normalizeImportUrl('http://localhost:3000')).toBe(
      'http://localhost:3000',
    );
  });
  it('trims surrounding whitespace and strips protocol-relative slashes', () => {
    expect(normalizeImportUrl('  stripe.com ')).toBe('https://stripe.com');
    expect(normalizeImportUrl('//stripe.com')).toBe('https://stripe.com');
  });
});

describe('fileNameFromUrl', () => {
  it('names the file after the host without its last label', () => {
    expect(fileNameFromUrl('https://analytics.sentry.com/x')).toBe(
      'analytics.sentry',
    );
    expect(fileNameFromUrl('https://e2e.com')).toBe('e2e');
    expect(fileNameFromUrl('https://www.stripe.com/pricing')).toBe('stripe');
    expect(fileNameFromUrl('http://localhost:3000')).toBe('localhost');
    expect(fileNameFromUrl('http://127.0.0.1:8080')).toBe('127.0.0.1');
  });
});

describe('pageNameFromUrl', () => {
  it('names a landing page after its host', () => {
    expect(pageNameFromUrl('https://www.stripe.com')).toBe('stripe.com');
    expect(pageNameFromUrl('https://stripe.com/?q=1#top')).toBe('stripe.com');
    expect(pageNameFromUrl('http://localhost:3000')).toBe('localhost');
    expect(pageNameFromUrl('http://127.0.0.1:8080')).toBe('127.0.0.1');
  });

  it('adds the last path segment after the host', () => {
    expect(pageNameFromUrl('https://stripe.com/pricing')).toBe(
      'stripe.com - pricing',
    );
    expect(pageNameFromUrl('https://stripe.com/docs/payments/?q=1')).toBe(
      'stripe.com - payments',
    );
    expect(pageNameFromUrl('https://analytics.sentry.com/x')).toBe(
      'analytics.sentry.com - x',
    );
    expect(pageNameFromUrl('https://example.com/caf%C3%A9')).toBe(
      'example.com - café',
    );
    expect(pageNameFromUrl('https://example.com/100%')).toBe(
      'example.com - 100%',
    );
  });

  it('keeps an unparsable target as typed', () => {
    expect(pageNameFromUrl('not a url')).toBe('not a url');
  });
});

const fill = {
  documents: fakeDocuments,
  reference: (workspaceId: string) => fakeDocuments.reference(workspaceId),
};

/** Until the background capture has filled the file (or failed). */
const settled = (workspaceId: string) =>
  vi.waitFor(() => {
    expect(importJob(workspaceId)?.status).not.toBe('importing');
  });

/** Imports land in a project like any other workspace. */
const importLocation = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
} as const;

describe('importWebPage', () => {
  it.each([
    '?access_token=secret',
    '?%61ccess%5Ftoken=secret',
    '?X-Amz-Signature=secret',
    '?code=secret',
    '#token=secret',
    '#/callback?refresh_token=secret',
  ])(
    'refuses a credential in %s before looking up the server capture target',
    async (suffix) => {
      const checkServerCaptureOrigin = vi.fn(async () => 'public' as const);
      await expect(
        importWebPage(`https://example.com/${suffix}`, {
          ...fill,
          catalog: createFakeWorkspaceCatalog().catalog,
          location: importLocation,
          checkServerCaptureOrigin,
        }),
      ).rejects.toThrow('without sign-in details');
      expect(checkServerCaptureOrigin).not.toHaveBeenCalled();
    },
  );

  it('normalizes the requested address and fills the opened workspace with the captured page', async () => {
    const fake = createFakeWorkspaceCatalog();
    const render = vi.fn(async () => captureResult(sampleTree));
    const { workspaceId, warnings } = await importWebPage(
      '  stripe.com/page?q=1  ',
      { ...fill, catalog: fake.catalog, location: importLocation, render },
    );

    expect(typeof workspaceId).toBe('string');
    expect(workspaceId.length).toBeGreaterThan(0);
    await settled(workspaceId);
    expect(importJob(workspaceId)).toBeUndefined();
    expect(render).toHaveBeenCalledExactlyOnceWith(
      'https://stripe.com/page?q=1',
      expect.any(AbortSignal),
    );
    expect(warnings).toEqual([]);

    // Re-open the workspace the way the editor does on navigation: the import
    // released its own handle; the pool coalesces this re-acquire. The forest
    // must be present.
    const doc = await WorkspaceDoc.open({
      workspaceId,
      workspaceName: 'stripe',
    });
    try {
      const page = doc.getPages()[0]!;
      expect(page.sceneGraph.getRootIds().length).toBeGreaterThan(0);
      // The converted tree has more than one node (frame + text + image).
      expect(page.sceneGraph.getAllNodes().size).toBeGreaterThan(1);
    } finally {
      await doc.destroy();
    }
  });

  it('holds its place with a frame the user can move, and lands there, keeping their page name', async () => {
    const fake = createFakeWorkspaceCatalog();
    let finish!: (capture: CapturedPageSource) => void;
    const { workspaceId } = await importWebPage('https://www.example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const doc = await WorkspaceDoc.open({ workspaceId });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      await vi.waitFor(() => expect(graph.getRootIds()).toHaveLength(1));
      const [frame] = graph.getRootIds();
      expect(graph.getNode(frame!)!.name).toBe('example.com');
      // While the page is captured, the user moves the frame and works on.
      await doc.atomic('Move', () =>
        graph.updateComponent(frame!, 'transform', { x: 900, y: 40 }),
      );
      doc.renamePage(page.id, 'Mine');

      finish(captureResult(sampleTree));
      await settled(workspaceId);
      expect(graph.getNode(frame!)).toBeUndefined();
      const [root] = graph.getRootIds();
      expect(graph.getNode(root!)!.name).toBe('example.com');
      expect(graph.getNode(root!)!.components.transform).toMatchObject({
        x: 900,
        y: 40,
      });
      expect(graph.getNode(root!)!.components.appearance.visible).toBe(true);
      expect(doc.getPages()[0]!.name).toBe('Mine');
    } finally {
      await doc.destroy();
    }
  });

  it('keeps the file when the capture fails, and fills it on retry', async () => {
    const fake = createFakeWorkspaceCatalog();
    const render = vi
      .fn()
      .mockRejectedValueOnce(new Error('Page did not respond'))
      .mockResolvedValue(captureResult(sampleTree));
    const { workspaceId } = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render,
    });
    await settled(workspaceId);
    const failed = importJob(workspaceId);
    expect(failed?.status).toBe('failed');
    expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();

    if (failed?.status === 'failed') failed.retry();
    await settled(workspaceId);
    expect(importJob(workspaceId)).toBeUndefined();
    const doc = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBeGreaterThan(
        1,
      );
    } finally {
      await doc.destroy();
    }
  });

  it('makes no file for a page whose host name does not exist', async () => {
    const fake = createFakeWorkspaceCatalog();
    const render = vi.fn(async () => captureResult(sampleTree));
    const lookupHost = vi.fn(async () => 'unresolvable' as const);
    await expect(
      importWebPage('missing.example', {
        ...fill,
        catalog: fake.catalog,
        location: importLocation,
        render,
        lookupHost,
      }),
    ).rejects.toBeInstanceOf(UnresolvablePageError);
    expect(lookupHost).toHaveBeenCalledWith('https://missing.example');
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });

  it('goes ahead when the device resolves the name or cannot tell', async () => {
    for (const answer of ['resolves', 'unknown'] as const) {
      const fake = createFakeWorkspaceCatalog();
      const result = await importWebPage('https://example.com', {
        ...fill,
        catalog: fake.catalog,
        location: importLocation,
        render: async () => captureResult(sampleTree),
        lookupHost: async () => answer,
      });
      expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();
      await settled(result.workspaceId);
      expect(importJob(result.workspaceId)).toBeUndefined();
    }
  });

  it('a lookup that rejects tells nothing, and the import goes ahead', async () => {
    const fake = createFakeWorkspaceCatalog();
    const result = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: async () => captureResult(sampleTree),
      lookupHost: () => Promise.reject(new Error('host gone')),
    });
    expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();
    await settled(result.workspaceId);
  });

  it('asks about the name while the file is being prepared, not after', async () => {
    const fake = createFakeWorkspaceCatalog();
    const order: string[] = [];
    const result = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: async () => captureResult(sampleTree),
      beforeRegister: async () => {
        order.push('before-register');
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
      lookupHost: async () => {
        order.push('lookup');
        return 'resolves';
      },
    });
    expect(order).toEqual(['lookup', 'before-register']);
    await settled(result.workspaceId);
  });

  it('leaves no held frame behind when a capture fails after the file was made', async () => {
    const fake = createFakeWorkspaceCatalog();
    const { workspaceId } = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: async () => {
        throw new Error('Page did not respond');
      },
      lookupHost: async () => 'unknown',
    });
    await settled(workspaceId);
    expect(importJob(workspaceId)?.status).toBe('failed');
    const doc = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('registers a project import at the requested catalog location', async () => {
    const fake = createFakeWorkspaceCatalog();
    const projectId = 'project-1' as import('@repo/workspace').ProjectId;

    const result = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: { kind: 'project', teamId: fakeTeamId, projectId },
      render: async () => captureResult(sampleTree),
    });

    expect(fake.catalog.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        id: result.workspaceId,
        name: 'example',
        location: { kind: 'project', teamId: fakeTeamId, projectId },
        actorId: fakeUserId,
      }),
    );
    result.dispose();
  });
});

it('uses current capture format and display density through the authenticated hosted endpoint', async () => {
  const fake = createFakeWorkspaceCatalog();
  const fixture = hostedCreatedWorkspaceFixture(
    signedInProductAuth().session,
    importLocation,
  );
  const id = 'hosted-web-' + crypto.randomUUID();
  fixture.expectCreate(id);
  let input: unknown;
  fixture.respondToCapture('https://example.com/page?q=1', async (request) => {
    input = await request.json();
    return {
      layerTree: sampleTree,
      warnings: [],
      metrics: { captureMs: 12, viewportWidth: 1440 },
    } satisfies CaptureResult;
  });
  vi.stubGlobal('devicePixelRatio', 1.5);
  try {
    const result = await importWebPage('https://example.com/page?q=1', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      hosted: {
        runtime: fixture.runtime,
        origin: fixture.runtime.links.capture({
          kind: 'project',
          id: fakeProjectId,
        }),
      },
      generateId: () => id,
    });
    await settled(result.workspaceId);
    result.dispose();
    expect(input).toEqual({
      json: {
        url: 'https://example.com/page?q=1',
        viewport: { width: 1440, height: 900, pixelRatio: 2, fullHeight: true },
        formatVersion: 2,
      },
    });
  } finally {
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});

it('registers web import through its original hosted parent and preserves the committed child', async () => {
  const fake = createFakeWorkspaceCatalog();
  const fixture = hostedCreatedWorkspaceFixture(
    signedInProductAuth().session,
    importLocation,
  );
  const id = 'hosted-web-' + crypto.randomUUID();
  fixture.expectCreate(id);
  try {
    const result = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      hosted: {
        runtime: fixture.runtime,
        origin: fixture.runtime.links.capture({
          kind: 'project',
          id: fakeProjectId,
        }),
      },
      generateId: () => id,
      render: async () => captureResult(sampleTree),
    });
    expect(result.workspaceId).toBe(id);
    expect(result.committed?.origin).toMatchObject({
      endpoint: fixture.runtime.scope.endpoint,
      accountId: fixture.runtime.scope.userId,
      sessionId: fixture.runtime.scope.sessionId,
      resource: { kind: 'workspace', id },
    });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
    result.dispose();
  } finally {
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});

it('checks original pre-register admission before capturing, without starting metadata or a local producer', async () => {
  const fake = createFakeWorkspaceCatalog();
  const pause = new Error('Paused before metadata');
  const render = vi.fn(async () => captureResult(sampleTree));
  const beforeRegister = vi.fn(async () => {
    throw pause;
  });
  await expect(
    importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render,
      beforeRegister,
    }),
  ).rejects.toBe(pause);
  expect(render).not.toHaveBeenCalled();
  expect(beforeRegister).toHaveBeenCalledOnce();
  expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  expect(fake.catalog.getLocalIdentity).not.toHaveBeenCalled();
});

/** A capture held until `finish`, recording the signal it was given. */
function heldCapture() {
  const held: {
    signal?: AbortSignal;
    finish?: (capture: CapturedPageSource) => void;
  } = {};
  const render = (_url: string, signal?: AbortSignal) =>
    new Promise<CapturedPageSource>((resolve) => {
      held.signal = signal;
      held.finish = resolve;
    });
  return { held, render };
}

async function rootCount(workspaceId: string) {
  const doc = await WorkspaceDoc.open({ workspaceId });
  try {
    return doc.getPages()[0]!.sceneGraph.getRootIds().length;
  } finally {
    await doc.destroy();
  }
}

describe('a background web import that is given up', () => {
  it('keeps filling the file when the dialog releases its result after the file was registered', async () => {
    const fake = createFakeWorkspaceCatalog();
    const { held, render } = heldCapture();
    const result = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render,
    });
    await vi.waitFor(() => expect(held.signal).toBeDefined());

    // The dialog closes, or its attempt is no longer current, once the file
    // is listed: only the warm doc is released.
    result.dispose();
    expect(held.signal!.aborted).toBe(false);
    expect(importJob(result.workspaceId)?.status).toBe('importing');
    held.finish!(captureResult(sampleTree));
    await settled(result.workspaceId);
    expect(importJob(result.workspaceId)).toBeUndefined();
    expect(await rootCount(result.workspaceId)).toBeGreaterThan(0);
  });

  it('stops writing and gives the place up when its owner ends while the page lands', async () => {
    const lifetime = new AbortController();
    let landing = false;
    let holds = 0;
    const documents = Object.assign(Object.create(fakeDocuments), {
      lifetime: lifetime.signal,
      open: async (ref: { workspaceId: string }) => {
        const opened = await fakeDocuments.open(
          ref as never,
          new AbortController().signal,
        );
        const hold = opened.doc.holdOutboundForAtomic.bind(opened.doc);
        // The frame is placed outside history, without a hold; the first
        // hold opens the content write, and the account ends right after.
        opened.doc.holdOutboundForAtomic = () => {
          const release = hold();
          if (++holds === 1) {
            landing = true;
            queueMicrotask(() => lifetime.abort());
          }
          return release;
        };
        return opened;
      },
    }) as typeof fakeDocuments;
    const fake = createFakeWorkspaceCatalog();
    const { workspaceId } = await importWebPage('https://example.com', {
      ...fill,
      documents,
      catalog: fake.catalog,
      location: importLocation,
      render: async () => captureResult(sampleTree),
    });
    await vi.waitFor(() => expect(landing).toBe(true));
    await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
    // Give a write that kept going the time to land.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await rootCount(workspaceId)).toBe(0);
  });

  it('is dropped, running or failed, when the account it ran for ends', async () => {
    const lifetime = new AbortController();
    const documents = Object.assign(Object.create(fakeDocuments), {
      lifetime: lifetime.signal,
    }) as typeof fakeDocuments;
    const fake = createFakeWorkspaceCatalog();
    const { held, render } = heldCapture();
    const running = await importWebPage('https://example.com', {
      ...fill,
      documents,
      catalog: fake.catalog,
      location: importLocation,
      render,
    });
    const failed = await importWebPage('https://example.org', {
      ...fill,
      documents,
      catalog: fake.catalog,
      location: importLocation,
      render: async () => {
        throw new Error('Page did not respond');
      },
    });
    await settled(failed.workspaceId);
    expect(importJob(failed.workspaceId)?.status).toBe('failed');
    await vi.waitFor(() => expect(held.signal).toBeDefined());

    lifetime.abort();
    expect(held.signal!.aborted).toBe(true);
    expect(importJob(running.workspaceId)).toBeUndefined();
    expect(importJob(failed.workspaceId)).toBeUndefined();
  });

  it('is dropped when its file is deleted', async () => {
    const fake = createFakeWorkspaceCatalog();
    let changed!: () => void;
    fake.catalog.subscribe = (listener) => {
      changed = listener;
      return () => undefined;
    };
    const { workspaceId } = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: async () => {
        throw new Error('Page did not respond');
      },
    });
    await settled(workspaceId);
    expect(importJob(workspaceId)?.status).toBe('failed');

    const row = fake.workspaces.find((w) => w.id === workspaceId)!;
    row.trashedAt = 2;
    changed();
    await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
  });
});

it('a held hosted capture writes nothing once its hosted authority retired', async () => {
  const fake = createFakeWorkspaceCatalog();
  const fixture = hostedCreatedWorkspaceFixture(
    signedInProductAuth().session,
    importLocation,
  );
  const id = 'hosted-web-' + crypto.randomUUID();
  fixture.expectCreate(id);
  const { held, render } = heldCapture();
  try {
    const result = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      hosted: {
        runtime: fixture.runtime,
        origin: fixture.runtime.links.capture({
          kind: 'project',
          id: fakeProjectId,
        }),
      },
      generateId: () => id,
      render,
    });
    await vi.waitFor(() => expect(held.finish).toBeDefined());
    await vi.waitFor(async () => expect(await rootCount(id)).toBe(1));

    // The permission gate retires the hosted owner while the page is captured.
    fixture.runtime.scope.destroy();
    held.finish!(captureResult(sampleTree));
    await vi.waitFor(async () => expect(await rootCount(id)).toBe(0));
    expect(importJob(id)).toBeUndefined();
    result.dispose();
  } finally {
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});
