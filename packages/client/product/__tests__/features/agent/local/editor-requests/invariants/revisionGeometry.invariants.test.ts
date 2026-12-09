import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  applyPatch,
  diff,
  fromWorkspace,
  parse,
  print,
  restrictToRenderScope,
} from '@repo/crystal-format';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import {
  measureLocalGeometry,
  measureRevisionGeometry,
} from '@/features/agent/local/editor-requests/measureLocalGeometry';
import { fixedGlyphProvider, noFonts } from '../_fixtures';

interface Child {
  readonly kind: 'rect' | 'text';
  readonly size: number;
  readonly label: string;
}
interface Board {
  readonly direction: 'row' | 'column';
  readonly gap: number;
  readonly padding: number;
  readonly width: number;
  readonly children: readonly Child[];
}

const child = fc.record({
  kind: fc.constantFrom('rect' as const, 'text' as const),
  size: fc.integer({ min: 1, max: 80 }),
  label: fc.stringMatching(/^[A-Za-z ]{1,12}$/),
});
const board = fc.record({
  direction: fc.constantFrom('row' as const, 'column' as const),
  gap: fc.integer({ min: 0, max: 24 }),
  padding: fc.integer({ min: 0, max: 24 }),
  width: fc.integer({ min: 20, max: 400 }),
  children: fc.array(child, { maxLength: 6 }),
});

function design(pageId: string, state: Board): string {
  const children = state.children
    .map((entry, index) =>
      entry.kind === 'rect'
        ? `<Rect id="c${index}" w={${entry.size}} h={${entry.size}}/>`
        : `<Text id="c${index}" w={${entry.size}} h={20} autoResize="auto-width">${entry.label}</Text>`,
    )
    .join('');
  return `<Crystal><Page id="${pageId}" name="Home"><Frame id="root" w={${state.width}} h={120} layout="${state.direction}" gap={${state.gap}} padding={${state.padding}}>${children}</Frame></Page></Crystal>`;
}

it.prop([fc.array(board, { minLength: 1, maxLength: 4 })], { numRuns: 15 })(
  'answers at the request revision exactly what a fresh import of its text answers',
  async (edits) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'revision-geometry',
    });
    const page = doc.getPages()[0]!;
    const view = createPageCanvasSession(
      doc,
      page,
      {
        viewId: 'geometry',
        paneId: 'main',
        resource: { kind: 'canvas', key: doc.id },
      },
      () => true,
    );
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    try {
      for (const edit of edits) {
        const next = parse(design(page.id, edit), { mode: 'strict' });
        const applied = await applyPatch(
          doc,
          diff(fromWorkspace(doc), next.doc),
          {
            label: 'Edit board',
            authority: { kind: 'user' },
          },
        );
        expect(applied.rejected).toEqual([]);
        const rootIds = ['root'];
        const request = {
          op: 'geometry' as const,
          documentId: doc.id,
          rootIds,
          crystal: print(
            restrictToRenderScope(fromWorkspace(doc), { rootIds }),
          ),
        };
        const imported = await measureLocalGeometry(request, deps);
        const live = await measureRevisionGeometry(
          { ...request, revision: doc.getRevision() },
          { ...deps, liveCanvas: view.session },
        );
        expect(live).toEqual(imported);
      }
    } finally {
      view.close();
      await doc.destroy();
    }
  },
);
