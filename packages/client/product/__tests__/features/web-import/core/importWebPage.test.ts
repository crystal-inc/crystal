import { hostedCreatedWorkspaceFixture } from '../../workspace-catalog/_hostedCreatedWorkspace';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { describe, expect, it, vi } from 'vitest';
import type { CaptureResult, WebImportLayerTree } from '@repo/api-contracts';
import { WorkspaceDoc } from '@repo/workspace';
import {
  importWebPage,
  normalizeImportUrl,
} from '@/features/web-import/core/importWebPage';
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
): CaptureResult {
  return {
    layerTree,
    warnings,
    metrics: { captureMs: 12, viewportWidth: 1440 },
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

/** Imports land in a project like any other workspace. */
const importLocation = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
} as const;

describe('importWebPage', () => {
  it('renders (injected fake), converts, and inserts into a fresh workspace', async () => {
    const fake = createFakeWorkspaceCatalog();
    const { workspaceId } = await importWebPage('https://example.com', {
      catalog: fake.catalog,
      location: importLocation,
      render: async () => captureResult(sampleTree),
    });

    expect(typeof workspaceId).toBe('string');
    expect(workspaceId.length).toBeGreaterThan(0);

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
      catalog: fake.catalog,
      location: importLocation,
      render: async (url) => {
        seenUrl = url;
        return captureResult(sampleTree);
      },
    });

    expect(seenUrl).toBe('https://example.com/page');
  });

  it('prepends https:// to a bare host before rendering', async () => {
    const fake = createFakeWorkspaceCatalog();
    let seenUrl: string | undefined;
    await importWebPage('  stripe.com  ', {
      catalog: fake.catalog,
      location: importLocation,
      render: async (url) => {
        seenUrl = url;
        return captureResult(sampleTree);
      },
    });
    expect(seenUrl).toBe('https://stripe.com');
  });

  it('reports no warnings for a clean capture + conversion', async () => {
    const fake = createFakeWorkspaceCatalog();
    const { warnings } = await importWebPage('https://example.com', {
      catalog: fake.catalog,
      location: importLocation,
      render: async () => captureResult(sampleTree),
    });
    expect(warnings).toEqual([]);
  });

  it('merges the server capture warnings with the client convert warnings', async () => {
    const fake = createFakeWorkspaceCatalog();
    // A tree whose image references a MISSING asset → the converter emits a
    // client-side fidelity warning. The server warnings are injected directly.
    const treeWithMissingAsset: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Root',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'image',
            name: 'Broken image',
            rect: { x: 0, y: 0, width: 50, height: 50 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            assetId: 'missing-asset',
          },
        ],
      },
      assets: [],
    };

    const { warnings } = await importWebPage('https://example.com', {
      catalog: fake.catalog,
      location: importLocation,
      render: async () =>
        captureResult(treeWithMissingAsset, [
          {
            code: 'PAGE_TRUNCATED',
            severity: 'warning',
            message: 'Page was truncated at 4000px.',
          },
          {
            code: 'UNSUPPORTED_NODE',
            severity: 'info',
            message: 'Skipped a <video> element.',
          },
        ]),
    });

    // Server messages first, then convert warnings.
    expect(warnings).toContain('Page was truncated at 4000px.');
    expect(warnings).toContain('Skipped a <video> element.');
    expect(
      warnings.some((w) =>
        w.includes('Image asset missing for "Broken image"'),
      ),
    ).toBe(true);
    expect(warnings.length).toBe(3);
  });

  it('registers a project import at the requested catalog location', async () => {
    const fake = createFakeWorkspaceCatalog();
    const projectId = 'project-1' as import('@repo/workspace').ProjectId;

    const result = await importWebPage('https://example.com', {
      catalog: fake.catalog,
      location: { kind: 'project', teamId: fakeTeamId, projectId },
      render: async () => captureResult(sampleTree),
    });

    expect(fake.catalog.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        id: result.workspaceId,
        name: 'example.com',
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
  const pause = new Error('Pause before creating the imported workspace');
  let input: unknown;
  fixture.respondToCapture('https://example.com', async (request) => {
    input = await request.json();
    return captureResult(sampleTree);
  });
  vi.stubGlobal('devicePixelRatio', 1.5);
  try {
    await expect(
      importWebPage('https://example.com', {
        catalog: fake.catalog,
        location: importLocation,
        hosted: {
          runtime: fixture.runtime,
          origin: fixture.runtime.links.capture({
            kind: 'project',
            id: fakeProjectId,
          }),
        },
        beforeRegister: () => {
          throw pause;
        },
      }),
    ).rejects.toBe(pause);
    expect(input).toEqual({
      json: {
        url: 'https://example.com',
        viewport: { width: 1440, height: 900, pixelRatio: 2, fullHeight: true },
        formatVersion: 2,
      },
    });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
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

it('checks original pre-register admission after web render/conversion without starting metadata or a local producer', async () => {
  const fake = createFakeWorkspaceCatalog();
  const pause = new Error('Paused before metadata');
  const render = vi.fn(async () => captureResult(sampleTree));
  const beforeRegister = vi.fn(async () => {
    throw pause;
  });
  await expect(
    importWebPage('https://example.com', {
      catalog: fake.catalog,
      location: importLocation,
      render,
      beforeRegister,
    }),
  ).rejects.toBe(pause);
  expect(render).toHaveBeenCalledOnce();
  expect(beforeRegister).toHaveBeenCalledOnce();
  expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  expect(fake.catalog.getLocalIdentity).not.toHaveBeenCalled();
});
