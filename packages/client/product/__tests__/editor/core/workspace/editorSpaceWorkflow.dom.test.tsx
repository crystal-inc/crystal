import '../../../features/onboarding/_existingAccountRpc';
import {
  awaitWorkspaceActionsIdle,
  runWorkspaceAction,
} from '@/features/editor/core/workspace/workspaceActions';
import { worldToScreen } from '@repo/engine/geometry';
import { __resetForMeasurement } from '@/testing';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import {
  documents,
  DocumentEditor,
  nativeViewportCalls,
  measuredCanvasGeometry,
  setupProductCanvasHarness,
} from './_productCanvasHarness';

setupProductCanvasHarness();

it.each(['immediate-hide', 'queued-hide', 'queued-align'])(
  'captures canvas marquee selection at Layers and queued Properties admission: %s',
  async (scenario) => {
    const queued = scenario !== 'immediate-hide';
    const aligning = scenario === 'queued-align';
    const doc = await WorkspaceTesting.open({
      workspaceId: `selection-admission-${scenario}-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    // Keep C clear of the multi-selection handles at the initial 20% zoom.
    const nodes = [50, 120, 800].map((x, index) => {
      const node = createNode('rect', {
        transform: { x, y: 50, width: 40, height: 40, rotation: 0 },
      });
      node.name = ['Marquee A', 'Marquee B', 'Unselected C'][index]!;
      graph.addNode(node);
      return node;
    });
    const reconcile = measuredCanvasGeometry();
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText(`Ready ${doc.id}`, {}, { timeout: 20_000 });
    await reconcile();
    const tree = screen.getByRole('tree', { name: 'Main layers' });
    const row = (name: string) => within(tree).getByRole('treeitem', { name });
    for (const node of nodes)
      expect(row(node.name).getAttribute('aria-selected')).toBe('false');
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-canvas-view="main-canvas"] canvas',
    )!;
    await waitFor(() =>
      expect(nativeViewportCalls[0]!.length).toBeGreaterThan(0),
    );
    const coords = (point: { x: number; y: number }) => {
      // Native camera offsets are in world units. DOM pointer coordinates use CSS pixels.
      const [worldX, worldY, scale] = nativeViewportCalls[0]!.at(-1)!;
      const viewport = { x: worldX * scale, y: worldY * scale, scale };
      const screen = worldToScreen(point, viewport);
      const bounds = canvas.getBoundingClientRect();
      return {
        clientX: screen.x + bounds.left,
        clientY: screen.y + bounds.top,
      };
    };
    await user.pointer([
      {
        keys: '[MouseLeft>]',
        target: canvas,
        coords: coords({ x: 180, y: 200 }),
      },
      { target: canvas, coords: coords({ x: 40, y: 40 }) },
      {
        keys: '[/MouseLeft]',
        target: canvas,
        coords: coords({ x: 40, y: 40 }),
      },
    ]);
    await waitFor(() => {
      expect(row('Marquee A').getAttribute('aria-selected')).toBe('true');
      expect(row('Marquee B').getAttribute('aria-selected')).toBe('true');
    });
    expect(row('Unselected C').getAttribute('aria-selected')).toBe('false');
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = queued
      ? runWorkspaceAction(doc, 'Preceding external I/O', () => held)
      : null;
    try {
      await user.click(
        aligning
          ? screen.getByRole('button', { name: 'Align left' })
          : within(row('Unselected C')).getByRole('button', {
              name: 'Hide layer Unselected C',
            }),
      );
      if (queued) {
        expect(graph.getNode(nodes[1]!.id)!.components.transform.x).toBe(120);
        expect(graph.getNode(nodes[2]!.id)!.components.appearance.visible).toBe(
          true,
        );
        await user.pointer({
          keys: '[MouseLeft]',
          target: canvas,
          coords: coords({ x: 820, y: 70 }),
        });
        await waitFor(() =>
          expect(row('Unselected C').getAttribute('aria-selected')).toBe(
            'true',
          ),
        );
        release();
        await pending;
      }
      await awaitWorkspaceActionsIdle(doc);
      await waitFor(() => {
        if (aligning)
          expect(graph.getNode(nodes[1]!.id)!.components.transform.x).toBe(50);
        else
          expect(
            graph.getNode(nodes[2]!.id)!.components.appearance.visible,
          ).toBe(false);
      });
      await user.keyboard('{Control>}z{/Control}');
      await waitFor(() => {
        expect(graph.getNode(nodes[2]!.id)!.components.appearance.visible).toBe(
          true,
        );
        expect(row('Marquee A').getAttribute('aria-selected')).toBe('true');
        expect(row('Marquee B').getAttribute('aria-selected')).toBe('true');
      });
      expect(row('Unselected C').getAttribute('aria-selected')).toBe('false');
      expect(graph.getNode(nodes[1]!.id)!.components.transform.x).toBe(120);
    } finally {
      release();
      await pending;
    }
  },
);
