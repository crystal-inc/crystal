/**
 * The three-dots menu on the Component section header, over a REAL document.
 *
 * Every assertion reads the graph the menu just wrote to, or the accessible
 * names a user would see — never a callback spy. What the menu offers is
 * derived from `instanceOverrides`, so a menu that listed something the
 * document does not override would fail here rather than in front of a user.
 *
 * `@testing-library/jest-dom` is not a dependency in this repo, so there is no
 * `toBeDisabled` / `toBeInTheDocument` / `toHaveTextContent` — the assertions
 * read DOM properties directly.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { instanceOverrides } from '@repo/engine/scene';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { InstanceMenu } from '@/features/editor/ui/properties/instance-menu';
import { sceneWithTwoInstances } from '../../core/operations/component-nodes/_instanceScene';

let disposeScene: (() => void) | null = null;

afterEach(() => {
  cleanup();
  disposeScene?.();
  disposeScene = null;
});

/**
 * The menu over a real document. `diverged` picks the instance the fixture
 * already made differ (A carries a property value, and gets an own fills
 * collection here) or the clean one, which matches its component exactly.
 */
async function renderInstanceMenu({ diverged }: { diverged: boolean }) {
  const scene = await sceneWithTwoInstances();
  disposeScene = scene.cleanup;

  const instanceId = diverged ? scene.instanceA : scene.cleanInstance;
  if (diverged) scene.graph.replaceCollectionItems(instanceId, 'fills', []);

  render(
    <InstanceMenu.Root instanceIds={[instanceId]}>
      <InstanceMenu.Trigger />
      <InstanceMenu.Content>
        <InstanceMenu.ResetAllItem />
        <InstanceMenu.ResetSpecificSub />
        <ContextMenu.Separator />
        <InstanceMenu.DetachItem />
      </InstanceMenu.Content>
    </InstanceMenu.Root>,
  );

  // safePolygon parks `pointer-events: none` on <body> while a submenu hover
  // grace window is open; jsdom never fires the real pointer movement that
  // clears it, so the guard has to be off for the submenu cases.
  return { ...scene, instanceId, user: userEvent.setup({ pointerEventsCheck: 0 }) };
}

describe('InstanceMenu', () => {
  it('offers nothing to reset on an instance that matches its component', async () => {
    // Greyed rather than hidden: the subject is one known instance, and a menu
    // that shrinks to just Detach reads as a missing feature.
    const { user } = await renderInstanceMenu({ diverged: false });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));

    const resetAll = await screen.findByRole('menuitem', { name: 'Reset instance' });
    const resetSpecific = screen.getByRole('menuitem', { name: 'Reset specific changes' });
    expect((resetAll as HTMLButtonElement).disabled).toBe(true);
    expect((resetSpecific as HTMLButtonElement).disabled).toBe(true);
  });

  it('lists only the changes that were actually made', async () => {
    const { user } = await renderInstanceMenu({ diverged: true });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reset specific changes' }));

    expect(await screen.findByRole('menuitem', { name: 'Fill' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'Effects' })).toBeNull();
  });

  it('resets the instance from the menu', async () => {
    const { user, graph, instanceId } = await renderInstanceMenu({ diverged: true });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reset instance' }));

    await waitFor(() =>
      expect(instanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]),
    );
  });

  it('resets one listed change and leaves the rest alone', async () => {
    const { user, graph, instanceId } = await renderInstanceMenu({ diverged: true });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reset specific changes' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Fill' }));

    await waitFor(() =>
      expect(instanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
        { kind: 'property', defId: expect.any(String), label: 'Label' },
      ]),
    );
  });

  it('shows the detach shortcut', async () => {
    // The shortcut span is `aria-hidden`, so the row's accessible name stays the
    // command alone — query by that, and read the glyphs off textContent.
    const { user } = await renderInstanceMenu({ diverged: true });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));

    const detach = await screen.findByRole('menuitem', { name: 'Detach instance' });
    expect(detach.textContent).toContain('B');
  });

  it('detaches the instance the menu was given', async () => {
    const { user, graph, instanceId } = await renderInstanceMenu({ diverged: true });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Detach instance' }));

    await waitFor(() =>
      expect(graph.getNode(instanceId)?.components.instance).toBeUndefined(),
    );
  });
});
