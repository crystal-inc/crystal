import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import { getAllRegistered } from '@repo/renderer';
import { createLocalResourceOwner } from '@/features/local-library/localResourceOwner';
vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts: async () => {},
}));
afterEach(() => vi.unstubAllGlobals());
it('restores native font coverage through the real registry and browser descriptor before preparation completes', async () => {
  const family = `Native Coverage ${crypto.randomUUID()}`;
  const descriptors: FontFaceDescriptors[] = [];
  vi.stubGlobal('document', { fonts: { add() {}, delete() {} } });
  vi.stubGlobal(
    'FontFace',
    class {
      constructor(
        _family: string,
        _body: unknown,
        descriptor: FontFaceDescriptors,
      ) {
        descriptors.push(descriptor);
      }
      async load() {
        return this;
      }
    },
  );
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: crypto.randomUUID(),
    imageStore: null,
  });
  doc.addFont({
    id: 'subset',
    family,
    weight: 400,
    italic: false,
    subsetTag: 'latin',
    unicodeRanges: [[0, 127]],
    bytes: new Uint8Array(
      readFileSync(
        new URL('../../../src/assets/fonts/InterVariable.ttf', import.meta.url),
      ),
    ),
  });
  doc
    .getPages()[0]!
    .sceneGraph.addNode(
      createNode(
        'text',
        {},
        {
          creationProperties: {
            ...DEFAULT_TEXT_CREATION_PROPERTIES,
            fontFamily: family,
          },
          content: { textContent: 'A' },
        },
      ),
    );
  const owner = createLocalResourceOwner(doc, undefined, {
    prepareExisting: true,
  });
  try {
    await owner.prepare('direct');
    expect(
      getAllRegistered().find((font) => font.family === family)?.unicodeRanges,
    ).toEqual([[0, 127]]);
    expect(descriptors.map((descriptor) => descriptor.unicodeRange)).toEqual([
      'U+0-7f',
    ]);
  } finally {
    owner.dispose();
    await doc.destroy();
  }
});
