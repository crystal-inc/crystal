/**
 * The three-dots menu on the Component section header, over a REAL document.
 *
 * Every assertion reads the graph the menu just wrote to, or the accessible
 * names a user would see — never a callback spy. What the menu offers is
 * derived from `listInstanceOverrides`, so a menu that listed something the
 * document does not override would fail here rather than in front of a user.
 *
 * `@testing-library/jest-dom` is not a dependency in this repo, so there is no
 * `toBeDisabled` / `toBeInTheDocument` / `toHaveTextContent` — the assertions
 * read DOM properties directly.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { listInstanceOverrides } from '@repo/engine/scene';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { InstanceMenu } from '@/features/editor/ui/properties/instance-menu';
import { sceneWithTwoInstances } from '../../../_instanceScene';

let disposeScene: (() => void) | null = null;

afterEach(() => {
  cleanup();
  disposeScene?.();
  disposeScene = null;
  clearAllToasts();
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
        <InstanceMenu.ResetSpecificSubmenu />
        <ContextMenu.Separator />
        <InstanceMenu.DetachItem />
      </InstanceMenu.Content>
    </InstanceMenu.Root>,
  );

  // safePolygon parks `pointer-events: none` on <body> while a submenu hover
  // grace window is open; jsdom never fires the real pointer movement that
  // clears it, so the guard has to be off for the submenu cases.
  return {
    ...scene,
    instanceId,
    user: userEvent.setup({ pointerEventsCheck: 0 }),
  };
}

describe('InstanceMenu', () => {
  it('offers nothing to reset on an instance that matches its component', async () => {
    // Greyed rather than hidden: the subject is one known instance, and a menu
    // that shrinks to just Detach reads as a missing feature.
    const { user } = await renderInstanceMenu({ diverged: false });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));

    const resetAll = await screen.findByRole('menuitem', {
      name: 'Reset instance',
    });
    const resetSpecific = screen.getByRole('menuitem', {
      name: 'Reset specific changes',
    });
    expect((resetAll as HTMLButtonElement).disabled).toBe(true);
    expect((resetSpecific as HTMLButtonElement).disabled).toBe(true);
  });

  it('lists only the changes that were actually made', async () => {
    const { user } = await renderInstanceMenu({ diverged: true });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reset specific changes' }),
    );

    expect(await screen.findByRole('menuitem', { name: 'Fill' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'Effects' })).toBeNull();
  });

  it('resets the instance from the menu, and stops offering it afterwards', async () => {
    const { user, graph, instanceId } = await renderInstanceMenu({
      diverged: true,
    });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reset instance' }),
    );

    await waitFor(() =>
      expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual(
        [],
      ),
    );

    // Reopening is what pins the re-derivation: a menu computed once would go
    // on offering a reset that has already happened.
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    const resetAll = await screen.findByRole('menuitem', {
      name: 'Reset instance',
    });
    const resetSpecific = screen.getByRole('menuitem', {
      name: 'Reset specific changes',
    });
    expect((resetAll as HTMLButtonElement).disabled).toBe(true);
    expect((resetSpecific as HTMLButtonElement).disabled).toBe(true);
  });

  it('resets one listed change, leaves the rest alone, and drops the row', async () => {
    const { user, graph, instanceId } = await renderInstanceMenu({
      diverged: true,
    });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reset specific changes' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Fill' }));

    await waitFor(() =>
      expect(listInstanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([
        { kind: 'property', defId: expect.any(String), label: 'Label' },
      ]),
    );

    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reset specific changes' }),
    );
    expect(
      await screen.findByRole('menuitem', { name: 'Label' }),
    ).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'Fill' })).toBeNull();
  });

  it('re-reads when the COMPONENT or the VARIANT moves, not only the instance', async () => {
    // An override is a disagreement, and the instance holds only one side of it.
    // The COMPONENT supplies the name being compared against and the VARIANT
    // supplies the size, so a write to either can start an override without the
    // instance being touched at all — and the menu has to notice while it is
    // open. Both halves are probed, because subscribing to one node and not the
    // other passes a test that only exercises the one.
    const { user, graph, doc, instanceId } = await renderInstanceMenu({
      diverged: true,
    });
    const instance = graph.getNode(instanceId)!.components.instance!;

    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reset specific changes' }),
    );
    expect(screen.queryByRole('menuitem', { name: 'Name' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Size' })).toBeNull();

    await doc.atomic('rename component', () => {
      graph.updateNode(instance.componentSetId, { name: 'Card v2' });
    });

    expect(await screen.findByRole('menuitem', { name: 'Name' })).toBeDefined();

    // Resizing the main component does not propagate to instances, so the
    // instance's unchanged box now disagrees with the variant's. That staleness
    // is a known consequence of having no propagation; what it pins HERE is that
    // the variant is subscribed to.
    await doc.atomic('resize variant', () => {
      graph.updateComponent(instance.variantId, 'transform', { width: 999 });
    });

    expect(await screen.findByRole('menuitem', { name: 'Size' })).toBeDefined();
  });

  it('shows the detach shortcut', async () => {
    // The shortcut span is `aria-hidden`, so the row's accessible name stays the
    // command alone — query by that, and read the glyphs off textContent.
    const { user } = await renderInstanceMenu({ diverged: true });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));

    const detach = await screen.findByRole('menuitem', {
      name: 'Detach instance',
    });
    expect(detach.textContent).toContain('B');
  });

  it('tells the user when a reset fails', async () => {
    // Selecting a row closes the menu and nothing else moves, so a failure that
    // went nowhere is indistinguishable from a row that never fired. The
    // operation reports rather than rejects, and the menu has to read that.
    const { user, graph, instanceId } = await renderInstanceMenu({
      diverged: true,
    });
    const write = vi.spyOn(graph, 'removeComponent').mockImplementation(() => {
      throw new Error('boom');
    });

    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reset instance' }),
    );

    await waitFor(() =>
      expect(getToastsSnapshot().map((t) => t.error)).toEqual([true]),
    );
    write.mockRestore();
    // And the failed action was rolled back, so nothing half-reset is left.
    expect(
      listInstanceOverrides(graph, graph.getNode(instanceId)!),
    ).not.toEqual([]);
  });

  it('detaches the instance the menu was given', async () => {
    const { user, graph, instanceId } = await renderInstanceMenu({
      diverged: true,
    });
    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Detach instance' }),
    );

    // No optional chain: a detach that DELETED the node would satisfy
    // `?.components.instance === undefined` while having lost the user's work.
    await waitFor(() => {
      const node = graph.getNode(instanceId);
      expect(node).toBeDefined();
      expect(node!.components.instance).toBeUndefined();
    });
  });
});
