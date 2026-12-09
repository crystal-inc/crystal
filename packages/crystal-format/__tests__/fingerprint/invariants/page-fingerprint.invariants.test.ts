import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  workspacePageFingerprint,
  workspacePageFingerprints,
} from '../../../src/fingerprint/pageFingerprint';

let counter = 0;

/**
 * Page A instances the set on page B; page C holds a text node and instances
 * nothing. Every id is fixed, so two documents built by this are the same content.
 */
async function seed(backend: 'yjs' | 'compact'): Promise<WorkspaceDoc> {
  const opts = { workspaceId: `fp-inv-${backend}-${counter++}` };
  const doc =
    backend === 'compact'
      ? await WorkspaceTesting.openCompact(opts)
      : await WorkspaceTesting.open(opts);
  const a = doc.getPages()[0]!.id;
  doc.addPage('B', { id: 'page-b' });
  doc.addPage('C', { id: 'page-c' });
  await doc.atomic('seed', () => {
    const b = doc.getPage('page-b')!.sceneGraph;
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    b.addNode(set, null);
    const variant = createNode('frame', {
      transform: { x: 20, y: 20, width: 160, height: 60 },
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    b.addNode(variant, 'set');
    const label = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
    });
    label.id = 'label';
    b.addNode(label, 'variant');
    const loose = createNode('rect', {
      transform: { x: 400, y: 0, width: 10, height: 10 },
    });
    loose.id = 'loose';
    b.addNode(loose, null);

    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 160, height: 60, rotation: 0 },
      componentSetId: 'set',
      variantId: 'variant',
    });
    instance.id = 'instance';
    doc.getPage(a)!.sceneGraph.addNode(instance, null);

    const c = doc.getPage('page-c')!.sceneGraph;
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 120, height: 24 },
    });
    text.id = 'text';
    c.addNode(text, null);
    c.editTextBody('text', (body) => body.setPlainText('Hello'));
  });
  return doc;
}

type Edit =
  | {
      readonly kind: 'move';
      readonly target: 'label' | 'loose';
      readonly dx: number;
    }
  | { readonly kind: 'rename' }
  | { readonly kind: 'background'; readonly color: string };

const editArb: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({
    kind: fc.constant('move' as const),
    target: fc.constantFrom('label' as const, 'loose' as const),
    dx: fc.integer({ min: 1, max: 50 }),
  }),
  fc.constant({ kind: 'rename' as const }),
  fc.record({
    kind: fc.constant('background' as const),
    color: fc.constantFrom('#101010', '#ffeedd'),
  }),
);

async function applyEdit(
  doc: WorkspaceDoc,
  edit: Edit,
  step: number,
): Promise<void> {
  await doc.atomic('edit', () => {
    if (edit.kind === 'rename') doc.renamePage('page-b', `B ${step}`);
    else if (edit.kind === 'background')
      doc.setPageCanvasBackground('page-b', {
        color: edit.color,
        pattern: 'plain',
      });
    else {
      const graph = doc.getPage('page-b')!.sceneGraph;
      const x = graph.getNode(edit.target)!.components.transform.x;
      graph.updateComponent(edit.target, 'transform', { x: x + edit.dx });
    }
  });
}

const sameContent = (left: WorkspaceDoc, right: WorkspaceDoc): void => {
  // Page A's id is minted per document; compare by position.
  expect([...workspacePageFingerprints(left).values()]).toEqual([
    ...workspacePageFingerprints(right).values(),
  ]);
};

it.prop([fc.array(editArb, { maxLength: 6 })], { numRuns: 15 })(
  'the same content on the Yjs and compact stores has the same fingerprints',
  async (edits) => {
    const yjs = await seed('yjs');
    const compact = await seed('compact');
    try {
      expect(
        compact.getPage('page-b')!.sceneGraph.getNode('label'),
      ).toBeDefined();
      expect(
        compact.getPage('page-c')!.sceneGraph.readTextBody('text'),
      ).toEqual(yjs.getPage('page-c')!.sceneGraph.readTextBody('text'));
      sameContent(yjs, compact);
      for (const [step, edit] of edits.entries()) {
        await applyEdit(yjs, edit, step);
        await applyEdit(compact, edit, step);
        sameContent(yjs, compact);
      }
    } finally {
      await yjs.destroy();
      await compact.destroy();
    }
  },
);

it.prop([fc.array(editArb, { minLength: 1, maxLength: 6 })], { numRuns: 30 })(
  'edits confined to page B move page A only when they touch the set A instances',
  async (edits) => {
    const doc = await seed('yjs');
    try {
      const a = doc.getPages()[0]!.id;
      const beforeA = workspacePageFingerprint(doc, a);
      const beforeC = workspacePageFingerprint(doc, 'page-c');
      for (const [step, edit] of edits.entries())
        await applyEdit(doc, edit, step);
      const touchesSet = edits.some(
        (edit) => edit.kind === 'move' && edit.target === 'label',
      );
      expect(workspacePageFingerprint(doc, a) !== beforeA).toBe(touchesSet);
      expect(workspacePageFingerprint(doc, 'page-c')).toBe(beforeC);
    } finally {
      await doc.destroy();
    }
  },
);
