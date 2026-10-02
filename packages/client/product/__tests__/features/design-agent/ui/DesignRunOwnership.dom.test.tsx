import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { DesignRunOwnership } from '@/features/design-agent/ui/DesignRunOwnership';
import { renderWithDoc } from '../../../_test-utils';

let detach: (() => void) | null = null;

afterEach(() => {
  cleanup();
  detach?.();
  detach = null;
  setCurrentDoc(null);
});

function frame(id: string, name: string) {
  return {
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }),
    id,
    name,
  };
}

async function renderOwnership(
  props: Partial<Parameters<typeof DesignRunOwnership>[0]> = {},
) {
  const onGrant = vi.fn();
  const view = await renderWithDoc(
    <DesignRunOwnership
      ownedRootIds={['hero', 'gone']}
      candidateRootIds={['other']}
      onGrant={onGrant}
      disabled={false}
      {...props}
    />,
    {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        graph.addNode(frame('hero', 'Hero'), null);
        graph.addNode(frame('other', 'Pricing'), null);
        detach = attachSceneGraph(graph);
      },
    },
  );
  return { ...view, onGrant };
}

describe('DesignRunOwnership', () => {
  it('lists the owned frames by name, falling back to the id', async () => {
    await renderOwnership();
    const owned = screen.getByRole('list', { name: 'Owned frames' });
    expect(
      within(owned)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Hero', 'gone']);
  });

  it('grants the selected frames that the run does not own yet', async () => {
    const { user, onGrant } = await renderOwnership();
    await user.click(
      screen.getByRole('button', { name: 'Give the agent this frame' }),
    );
    expect(onGrant).toHaveBeenCalledWith(['other']);
  });

  it('cannot grant when the selection adds no frame', async () => {
    await renderOwnership({ candidateRootIds: [] });
    expect(
      (
        screen.getByRole('button', {
          name: 'Give the agent this frame',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('cannot grant while commands are unavailable', async () => {
    await renderOwnership({ disabled: true });
    expect(
      (
        screen.getByRole('button', {
          name: 'Give the agent this frame',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});
