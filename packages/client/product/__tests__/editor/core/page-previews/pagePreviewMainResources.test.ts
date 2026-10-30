import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createPagePreviewMainResources } from '@/features/editor/core/page-previews/pagePreviewMainResources';
import { pagePreviewFontFaceKey } from '@/features/editor/core/page-previews/worker/pagePreviewProtocol';

const residency = vi.hoisted(() => ({
  registered: [
    {
      family: 'Roboto',
      weight: 400,
      italic: false,
      subsetTag: 'latin',
      hash: 'latin-v1',
      buffer: new Uint8Array([1]).buffer,
    },
  ],
  ensure: vi.fn(async () => {}),
}));
vi.mock('@repo/renderer', async (original) => ({
  ...(await original<typeof import('@repo/renderer')>()),
  getAllRegistered: () => residency.registered,
}));
vi.mock('@/features/workspace-preview/generation/previewFontSource', () => ({
  editorPreviewFontSource: { ensureUsagesResident: residency.ensure },
}));

let doc: WorkspaceDoc | null = null;
afterEach(async () => {
  await doc?.destroy();
  doc = null;
  vi.clearAllMocks();
});

it('rechecks current characters while returning only new or changed physical faces', async () => {
  doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w1' });
  const source = createPagePreviewMainResources(doc);
  const tuple = { family: 'Roboto', weight: 400, italic: false, text: 'A' };
  const initial = await source.fonts([tuple]);
  expect(initial.map((font) => [font.subsetTag, [...font.bytes]])).toEqual([
    ['latin', [1]],
  ]);
  const known = initial.map(pagePreviewFontFaceKey);
  expect(await source.fonts([tuple], known)).toEqual([]);
  residency.registered.push({
    ...tuple,
    subsetTag: 'cyrillic',
    hash: 'cyrillic-v1',
    buffer: new Uint8Array([2]).buffer,
  });
  const added = await source.fonts([{ ...tuple, text: 'Ж' }], known);
  expect(added.map((font) => [font.subsetTag, [...font.bytes]])).toEqual([
    ['cyrillic', [2]],
  ]);
  expect(residency.ensure).toHaveBeenLastCalledWith([
    { family: 'Roboto', weight: 400, italic: false, codepoints: [0x0416] },
  ]);
  residency.registered[0] = {
    ...residency.registered[0]!,
    hash: 'latin-v2',
    buffer: new Uint8Array([3]).buffer,
  };
  const replaced = await source.fonts(
    [tuple],
    [...known, ...added.map(pagePreviewFontFaceKey)],
  );
  expect(replaced.map((font) => [...font.bytes])).toEqual([[3]]);
});
