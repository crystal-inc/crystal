import { expect, it, vi } from 'vitest';
import { captureLocalPage } from '@/features/agent/local/editor-requests/captureLocalPage';

const request = {
  op: 'capture-page' as const,
  documentId: 'doc',
  url: 'https://example.com',
};
const signal = new AbortController().signal;
it.each(['file:///tmp/private', 'https://u:p@example.com'])(
  'refuses %s before browser I/O',
  async (url) => {
    const capturePage = vi.fn();
    await expect(
      captureLocalPage(
        { ...request, url },
        {
          browser: { capturePage } as never,
          signal,
          resolveFontFamily: () => 'Inter',
        },
      ),
    ).rejects.toMatchObject({ code: 'capture-refused' });
    expect(capturePage).not.toHaveBeenCalled();
  },
);
it('requires native capture instead of silently returning an empty reference', async () => {
  await expect(
    captureLocalPage(request, {
      browser: {} as never,
      signal,
      resolveFontFamily: () => 'Inter',
    }),
  ).rejects.toMatchObject({ code: 'unavailable' });
});
it.each([
  ['busy', 'capture-busy'],
  ['capture-timeout', 'capture-timeout'],
  ['capture-failed', 'capture-failed'],
])('maps browser %s', async (error, code) => {
  const capturePage = vi.fn(async () => ({
    ok: false,
    error,
    message: 'failed',
  }));
  await expect(
    captureLocalPage(request, {
      browser: { capturePage } as never,
      signal,
      resolveFontFamily: () => 'Inter',
    }),
  ).rejects.toMatchObject({ code });
  expect(capturePage).toHaveBeenCalledWith({
    url: 'https://example.com/',
    viewport: { width: 1440, height: 900, pixelRatio: 1 },
    screenshot: { maxHeightPx: 4096 },
    signal,
  });
});

it('converts captured layers in an ephemeral workspace and strips image sources', async () => {
  const { WorkspaceDoc } = await import('@repo/workspace');
  const { fromWorkspace, print } = await import('@repo/crystal-format');
  const activeDocument = await WorkspaceDoc.createEphemeral({
    workspaceId: 'active',
  });
  const before = print(fromWorkspace(activeDocument));
  const beforeSnapshot = activeDocument.captureSnapshot().update;
  const capturePage = vi.fn(async () => ({
    ok: true,
    layerTree: {
      root: {
        kind: 'frame',
        name: 'Reference page',
        rect: { x: 0, y: 0, width: 1440, height: 900 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'image',
            name: 'Reference photo',
            rect: { x: 10, y: 20, width: 100, height: 80 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            assetId: 'photo',
          },
        ],
      },
      assets: [
        {
          id: 'photo',
          dataUrl:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l4sAAAAASUVORK5CYII=',
        },
      ],
    },
    warnings: [
      { code: 'x'.repeat(600) },
      ...Array.from({ length: 12 }, () => ({ code: 'extra' })),
    ],
    screenshot: { mediaType: 'image/png', base64: 'aGVsbG8=' },
  }));
  let ephemeralWorkspace: import('@repo/workspace').WorkspaceDoc | undefined;
  let destroyed: ReturnType<typeof vi.spyOn> | undefined;
  const realCreate = WorkspaceDoc.createEphemeral;
  const createAgain = vi
    .spyOn(WorkspaceDoc, 'createEphemeral')
    .mockImplementation(async (...args) => {
      ephemeralWorkspace = await realCreate.apply(WorkspaceDoc, args);
      destroyed = vi.spyOn(ephemeralWorkspace, 'destroy');
      return ephemeralWorkspace;
    });
  try {
    const result = await captureLocalPage(request, {
      browser: { capturePage } as never,
      signal,
      resolveFontFamily: () => 'Inter',
    });
    expect(result.crystal).toContain('Reference photo');
    expect(result.crystal).not.toContain('src=');
    expect(result.crystal).not.toContain('data:image');
    expect(result.screenshot).toEqual({
      mediaType: 'image/png',
      base64: 'aGVsbG8=',
    });
    expect(result.warnings).toHaveLength(10);
    expect(result.warnings[0]).toHaveLength(512);
    expect(destroyed).toHaveBeenCalledTimes(1);
    expect(print(fromWorkspace(activeDocument))).toBe(before);
    expect(activeDocument.captureSnapshot().update).toEqual(beforeSnapshot);
  } finally {
    createAgain.mockRestore();
    await activeDocument.destroy();
  }
});
