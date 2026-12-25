import '../../../features/onboarding/_existingAccountRpc';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { stopPrototype } from '@/features/editor/core/prototype/prototypePlayback';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { installBrowserHost } from '../../../_browserHostFixture';
import {
  documents,
  DocumentEditor,
  setupProductCanvasHarness,
} from './_productCanvasHarness';

setupProductCanvasHarness();
afterEach(() => stopPrototype());

function OpenBrowserTab() {
  const editor = useEditorSpace();
  return (
    <button onClick={() => void editor!.browserTabs.open()}>Browse</button>
  );
}

/** A screen that starts a flow, beside a layer that is out of line with it. */
async function openEditor() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `playing-canvas-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const add = (type: 'frame' | 'rect', name: string, x: number) => {
    const node = createNode(type, {
      transform: { x, y: x, width: 200, height: 200, rotation: 0 },
    });
    node.name = name;
    graph.addNode(node);
    return node.id;
  };
  const home = add('frame', 'Home', 0);
  add('rect', 'Loose', 400);
  graph.updateComponent(home, 'prototype', {
    interactions: [],
    flowStart: { name: 'Main' },
  });
  const user = userEvent.setup();
  render(
    <DocumentEditor doc={doc}>
      <OpenBrowserTab />
    </DocumentEditor>,
  );
  await screen.findByText(`Ready ${doc.id}`, {}, { timeout: 20_000 });
  return { doc, graph, user };
}

const layer = (name: string) =>
  within(screen.getByRole('tree', { name: 'Main layers' })).getByRole(
    'treeitem',
    { name },
  );
const player = () =>
  screen.queryByRole('toolbar', { name: 'Prototype player' });

/** Every editing key and clipboard event the canvas answers while editing. */
async function pressEditingKeys(
  user: ReturnType<typeof userEvent.setup>,
  doc: WorkspaceDoc,
) {
  await user.keyboard('{Control>}a{/Control}');
  await user.keyboard('{Alt>}a{/Alt}');
  await user.keyboard('{Control>}{Shift>}k{/Shift}{/Control}');
  await user.cut();
  await user.keyboard('{Delete}');
  await user.keyboard('{Control>}z{/Control}');
  await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
  await awaitWorkspaceActionsIdle(doc);
}

it('runs no editing shortcut, cut, undo or redo while a prototype plays', async () => {
  const { doc, graph, user } = await openEditor();
  // One step to undo, so an undo let through would show.
  await user.click(layer('Loose'));
  await user.keyboard('{Control>}d{/Control}');
  await waitFor(() => expect(graph.getRootIds()).toHaveLength(3));
  await user.click(screen.getByRole('button', { name: 'Play prototype' }));
  expect(player()).not.toBeNull();
  const before = JSON.stringify([...graph.getAllNodes().values()]);

  await pressEditingKeys(user, doc);

  expect(JSON.stringify([...graph.getAllNodes().values()])).toBe(before);
  expect(layer('Home').getAttribute('aria-selected')).toBe('false');
  expect(player()).not.toBeNull();

  // The same keys edit again once the play is over.
  await user.keyboard('{Escape}');
  expect(player()).toBeNull();
  await user.keyboard('{Control>}a{/Control}');
  await user.cut();
  await waitFor(() => expect(graph.getRootIds()).toHaveLength(0));
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(graph.getRootIds()).toHaveLength(3));
});

it('ends the play when a browser tab covers the canvas', async () => {
  const host = installBrowserHost();
  try {
    const { user } = await openEditor();
    await user.click(layer('Loose'));
    await user.click(screen.getByRole('button', { name: 'Play prototype' }));
    expect(player()).not.toBeNull();

    await act(() => user.click(screen.getByRole('button', { name: 'Browse' })));

    expect(player()).toBeNull();
    // The page itself did not change, so it is left as an Exit leaves it.
    expect(layer('Loose').getAttribute('aria-selected')).toBe('true');
  } finally {
    host.restore();
  }
});
