import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';

const printed = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../src/scene/nodeConversion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/scene/nodeConversion')>();
  return {
    ...actual,
    crystalNodeFromBaseNode: (...args: Parameters<typeof actual.crystalNodeFromBaseNode>) => {
      printed.count += 1;
      return actual.crystalNodeFromBaseNode(...args);
    },
  };
});

const { workspacePageFingerprint } = await import('../../src/fingerprint/pageFingerprint');

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

async function seed(): Promise<string> {
  doc = await WorkspaceTesting.open({ workspaceId: 'fp-reuse' });
  const page = doc.getPages()[0]!;
  await doc.atomic('seed', () => {
    for (let index = 0; index < 20; index++) {
      const rect = createNode('rect', { transform: { x: index * 50, y: 0, width: 40, height: 40 } });
      rect.id = `rect-${index}`;
      page.sceneGraph.addNode(rect, null);
    }
    const text = createNode('text', { transform: { x: 0, y: 100, width: 200, height: 20 } });
    text.id = 'copy';
    page.sceneGraph.addNode(text, null);
  });
  await doc.atomic('text', () => {
    page.sceneGraph.editTextBody('copy', (body) => body.setPlainText('Hello'));
  });
  return page.id;
}

it('prints only the nodes that changed since the previous fingerprint', async () => {
  const pageId = await seed();
  workspacePageFingerprint(doc, pageId);
  printed.count = 0;
  workspacePageFingerprint(doc, pageId);
  expect(printed.count).toBe(0);

  await doc.atomic('rename', () => {
    doc.getPage(pageId)!.sceneGraph.updateNode('rect-3', { name: 'Renamed' });
  });
  workspacePageFingerprint(doc, pageId);
  expect(printed.count).toBe(1);
});

it('follows a text body edited in place', async () => {
  const pageId = await seed();
  const before = workspacePageFingerprint(doc, pageId);
  await doc.atomic('type', () => {
    doc.getPage(pageId)!.sceneGraph.editTextBody('copy', (body) => body.setPlainText('Goodbye'));
  });
  expect(workspacePageFingerprint(doc, pageId)).not.toBe(before);
});
