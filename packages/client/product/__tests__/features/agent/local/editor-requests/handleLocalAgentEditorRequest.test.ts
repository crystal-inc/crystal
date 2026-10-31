import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { LocalAgentEditorRequestError } from '@/platform';
import { handleLocalAgentEditorRequest } from '@/features/agent/local/editor-requests/handleLocalAgentEditorRequest';
import { crystalPage, fakeRasterizer, fixedGlyphProvider, noFonts } from './_fixtures';

const GEOMETRY = {
  op: 'geometry' as const,
  documentId: 'doc',
  crystal: crystalPage(`    <Rect id="a" x={0} y={0} w={10} h={10} />`),
  rootIds: ['a'],
};

const deps = (findDocument: (id: string) => unknown) => ({
  findDocument: findDocument as never,
  provider: () => fixedGlyphProvider,
  rasterizer: () => fakeRasterizer().rasterizer,
  fonts: noFonts,
});

it('a document that is not open here answers unavailable', async () => {
  const pending = handleLocalAgentEditorRequest(
    GEOMETRY,
    new AbortController().signal,
    deps(() => undefined),
  );
  await expect(pending).rejects.toBeInstanceOf(LocalAgentEditorRequestError);
  await expect(pending).rejects.toMatchObject({ code: 'unavailable' });
});

it('routes a request for an open document by its op', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
  const result = await handleLocalAgentEditorRequest(
    GEOMETRY,
    new AbortController().signal,
    deps((id) => (id === 'doc' ? doc : undefined)),
  );
  expect(result.op).toBe('geometry');
});
