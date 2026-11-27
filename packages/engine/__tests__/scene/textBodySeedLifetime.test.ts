import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import * as Y from 'yjs';
import { expect, it } from 'vitest';
import { createTestNode } from '../../src/testing';
import { SceneGraph } from '../../src/scene/SceneGraph';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

function closedDocumentWithUnreadBodies(): WeakRef<Y.Doc> {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
  for (let index = 0; index < 3; index += 1)
    graph.addNode(createTestNode('text'));
  graph.destroy();
  return new WeakRef(doc);
}

it('does not keep a closed document alive through the seeds of bodies nobody read', async () => {
  const closed = closedDocumentWithUnreadBodies();
  for (let round = 0; round < 4 && closed.deref(); round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
  }
  expect(closed.deref()).toBeUndefined();
});
