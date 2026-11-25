import { hostedCreatedWorkspaceFixture } from '../../workspace-catalog/_hostedCreatedWorkspace';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { describe, expect, it, vi } from 'vitest';
import type { CaptureResult, WebImportLayerTree } from '@repo/api-contracts';
import { WorkspaceDoc } from '@repo/workspace';
import {
  fileNameFromUrl,
  importWebPage,
  normalizeImportUrl,
} from '@/features/web-import/core/importWebPage';
import {
  awaitWorkspaceFill,
  isWorkspaceFilling,
  WorkspaceFillError,
} from '@/features/workspace-runtime/workspaceFills';
import { getOpeningProgress } from '@/features/editor/core/opening/openingProgress';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import type { CapturedPageSource } from '@/features/web-import/background/convertCapturedPage';
import { fakeDocuments } from '../_fakeDocuments';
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
    expect(fileNameFromUrl('https://www.stripe.com')).toBe('stripe');
    expect(fileNameFromUrl('http://localhost:3000')).toBe('localhost');
    expect(fileNameFromUrl('http://127.0.0.1:8080')).toBe('127.0.0.1');
  });
});

const fill = {
  documents: fakeDocuments,
  reference: (workspaceId: string) => fakeDocuments.reference(workspaceId),
};

/** Until the background capture has filled the file (or failed). */
const settled = (workspaceId: string) =>
  awaitWorkspaceFill(workspaceId).catch(() => {});
const openingOf = (workspaceId: string) =>
  getOpeningProgress(
    workspaceViewIdentity(workspaceId, fakeDocuments.reference(workspaceId))
      .key,
  );

/** Imports land in a project like any other workspace. */
const importLocation = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
} as const;

describe('importWebPage', () => {
  it('opens a fresh workspace at once and fills it once the page is captured', async () => {
    const fake = createFakeWorkspaceCatalog();
    const { workspaceId } = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: async () => captureResult(sampleTree),
    });

    expect(typeof workspaceId).toBe('string');
    expect(workspaceId.length).toBeGreaterThan(0);
    await settled(workspaceId);
    expect(isWorkspaceFilling(workspaceId)).toBe(false);

    // Re-open the workspace the way the editor does on navigation — the import
    // released its own handle; the pool coalesces this re-acquire. The forest
    // must be present.
    const doc = await WorkspaceDoc.open({
      workspaceId,
      workspaceName: 'example.com',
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

  it('passes the requested url through to the render dependency', async () => {
    const fake = createFakeWorkspaceCatalog();
    let seenUrl: string | undefined;
    await importWebPage('https://example.com/page', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: async (url) => {
        seenUrl = url;
        return captureResult(sampleTree);
      },
    });

    await vi.waitFor(() => expect(seenUrl).toBe('https://example.com/page'));
  });

  it('prepends https:// to a bare host before rendering', async () => {
    const fake = createFakeWorkspaceCatalog();
    let seenUrl: string | undefined;
    await importWebPage('  stripe.com  ', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: async (url) => {
        seenUrl = url;
        return captureResult(sampleTree);
      },
    });
    await vi.waitFor(() => expect(seenUrl).toBe('https://stripe.com'));
  });

  it('reports no warnings for a clean capture + conversion', async () => {
    const fake = createFakeWorkspaceCatalog();
    const { warnings } = await importWebPage('https://example.com', {
      ...fill,
      catalog: fake.catalog,
      location: importLocation,
      render: async () => captureResult(sampleTree),
    });
    expect(warnings).toEqual([]);
  });

  it('writes nothing until the page is captured, then the whole page at once, named after its host', async () => {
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
    // Opening the file waits for the import, its bar standing for it.
    expect(isWorkspaceFilling(workspaceId)).toBe(true);
    expect(openingOf(workspaceId)).toMatchObject({
      reached: 0,
      done: false,
      note: 'Importing example.com…',
    });
    const doc = await WorkspaceDoc.open({ workspaceId });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      expect(graph.getRootIds()).toEqual([]);
      doc.renamePage(page.id, 'Mine');

      finish(captureResult(sampleTree));
      await settled(workspaceId);
      expect(isWorkspaceFilling(workspaceId)).toBe(false);
      // The import's stretches are behind; the file's own opening is next.
      expect(openingOf(workspaceId)?.reached).toBeGreaterThan(0.5);
      const [root] = graph.getRootIds();
      expect(graph.getNode(root!)).toMatchObject({
        name: 'example.com',
        components: {
          transform: { x: 0, y: 0 },
          appearance: { visible: true },
        },
      });
      expect(doc.getPages()[0]!.name).toBe('Mine');
    } finally {
      await doc.destroy();
    }
  });

  it('fails the opening when the capture fails, and imports again when opened again', async () => {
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
    await expect(awaitWorkspaceFill(workspaceId)).rejects.toBeInstanceOf(
      WorkspaceFillError,
    );
    expect(isWorkspaceFilling(workspaceId)).toBe(true);
    expect(openingOf(workspaceId)).toBeNull();
    expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();
    // Nothing of the failed attempt is left in the file.
    const empty = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(empty.getPages()[0]!.sceneGraph.getRootIds()).toEqual([]);
    } finally {
      await empty.destroy();
    }

    // Opening it again (the failure screen's retry) runs the import again.
    await awaitWorkspaceFill(workspaceId);
    expect(isWorkspaceFilling(workspaceId)).toBe(false);
    const doc = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBeGreaterThan(
        1,
      );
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
  fixture.respondToCapture('https://example.com', async (request) => {
    input = await request.json();
    return {
      layerTree: sampleTree,
      warnings: [],
      metrics: { captureMs: 12, viewportWidth: 1440 },
    } satisfies CaptureResult;
  });
  vi.stubGlobal('devicePixelRatio', 1.5);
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
    });
    await settled(result.workspaceId);
    result.dispose();
    expect(input).toEqual({
      json: {
        url: 'https://example.com',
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
