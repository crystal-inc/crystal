import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { createTestNode } from '@repo/engine/testing';
import { createInstanceNode } from '@repo/engine/nodes';
import {
  componentLayerId,
  nodeSceneTarget,
  type SceneGraph,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  PropertyPanelSelectionHarness,
  resolveTestSceneTarget,
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../../_test-utils';
import {
  INSIDE_INSTANCE_MESSAGE,
  MULTI_SELECTION_MESSAGE,
  NO_INTERACTIONS_MESSAGE,
  PrototypeSection,
} from '@/features/editor/ui/properties/sections/PrototypeSection';
import { usePrototypeFocusStore } from '@/features/editor/core/stores/prototypeFocus';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks/useSelectedScene';
import { prototypeOf as effectivePrototypeOf } from '@/features/editor/core/prototype/prototypeTypes';
import { PropertiesModeSwitch } from '@/features/editor/ui/properties/sections/PropertiesModeSwitch';
import {
  usePropertiesPanelMode,
  usePrototypeInteractions,
} from '@/features/editor/core/hooks';

const LABEL_LAYER = componentLayerId('label');

/** The section over arbitrary scene targets, an instance layer included. */
function TargetsHarness({ targets }: { targets: readonly SceneTarget[] }) {
  const resolved = useResolvedSceneTargets(targets).targets;
  return (
    <PrototypeSection selection={createPropertyPanelSelection(resolved)} />
  );
}

function seed(graph: SceneGraph) {
  graph.addNode({ ...createTestNode('frame'), id: 'home', name: 'Home' });
  graph.addNode({ ...createTestNode('frame'), id: 'detail', name: 'Detail' });
  graph.addNode(
    { ...createTestNode('rect'), id: 'button', name: 'Button' },
    'home',
  );
  graph.addNode({
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
    name: 'Chip',
  });
  graph.addNode(
    {
      ...createTestNode('frame', {
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      }),
      id: 'variant',
      name: 'Default',
    },
    'set',
  );
  graph.addNode(
    {
      ...createTestNode('rect', { componentLayer: { id: LABEL_LAYER } }),
      id: 'label',
      name: 'Label',
      // An interaction on the component's layer: inside an instance it never runs.
    },
    'variant',
  );
  graph.updateComponent('label', 'prototype', {
    interactions: [
      { id: 'on-label', trigger: { kind: 'click' }, action: { kind: 'back' } },
    ],
  });
  graph.addNode(
    {
      ...createInstanceNode({
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
        componentSetId: 'set',
        variantId: 'variant',
      }),
      id: 'chip',
      name: 'Chip',
    },
    'home',
  );
}

async function renderSection(ids: readonly string[]) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={ids} component={PrototypeSection} />,
    { setup: (doc) => seed(attachLiveTestScene(doc).sceneGraph) },
  );
  const graph = utils.doc.getPages()[0]!.sceneGraph;
  utils.doc.undo.stopCapturing();
  return {
    ...utils,
    graph,
    prototypeOf: (id: string) => effectivePrototypeOf(graph.getNode(id)),
  };
}

async function choose(user: UserEvent, combobox: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: combobox }));
  await user.click(screen.getByRole('option', { name: option }));
}

/** The row whose sentence starts with `sentence`. */
async function findRow(sentence: string) {
  return screen.findByRole('group', {
    name: (name) => name.startsWith(sentence),
  });
}

async function openAnimation(user: UserEvent) {
  await user.click(screen.getByRole('button', { name: /^Animation/ }));
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  usePrototypeFocusStore.setState({ focused: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
});

describe('PrototypeSection', () => {
  it('adds a click that navigates to another screen, opened and focused, as one undo entry', async () => {
    const { user, doc, prototypeOf } = await renderSection(['button']);
    expect(screen.getByText(NO_INTERACTIONS_MESSAGE)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add interaction' }));
    await waitFor(() =>
      expect(prototypeOf('button')!.interactions).toMatchObject([
        {
          trigger: { kind: 'click' },
          action: { kind: 'navigate', frameId: 'detail' },
        },
      ]),
    );
    expect(doc.undo.peekUndoLabel()).toBe('Add interaction');
    const row = await findRow('On click → Detail');
    expect(row.getAttribute('aria-label')).toBe('On click → Detail');
    // A new interaction is the focused one, so its row is open.
    const id = prototypeOf('button')!.interactions[0]!.id;
    expect(usePrototypeFocusStore.getState().focused).toEqual({
      nodeId: 'button',
      interactionId: id,
    });
    expect(within(row).getByRole('button', { expanded: true })).toBeTruthy();
  });

  it('reads a collapsed row as one sentence: trigger → target, animation', async () => {
    const { graph } = await renderSection(['button']);
    act(() =>
      graph.updateComponent('button', 'prototype', {
        interactions: [
          {
            id: 'push',
            trigger: { kind: 'click' },
            action: {
              kind: 'navigate',
              frameId: 'detail',
              transition: {
                kind: 'push',
                direction: 'right',
                durationMs: 300,
                easing: 'ease-out',
              },
            },
          },
          {
            id: 'later',
            trigger: { kind: 'after-delay', delayMs: 2000 },
            action: {
              kind: 'open-overlay',
              frameId: 'home',
              position: 'bottom',
              closeOnOutsideClick: true,
              transition: {
                kind: 'dissolve',
                durationMs: 200,
                easing: 'linear',
              },
            },
          },
          { id: 'back', trigger: { kind: 'click' }, action: { kind: 'back' } },
        ],
      }),
    );
    expect(
      (await screen.findAllByRole('group'))
        .map((group) => group.getAttribute('aria-label'))
        .filter((name) => name?.includes('→')),
    ).toEqual([
      'On click → Detail, Push ←',
      'After 2 s → Overlay · Home, Dissolve',
      'On click → Back',
    ]);
  });

  it('edits trigger, action, destination and transition from the opened row', async () => {
    const { user, prototypeOf } = await renderSection(['button']);
    await user.click(screen.getByRole('button', { name: 'Add interaction' }));
    await findRow('On click → Detail');

    await choose(user, 'Trigger', 'After delay');
    await waitFor(() =>
      expect(prototypeOf('button')!.interactions[0]!.trigger.kind).toBe(
        'after-delay',
      ),
    );
    expect(screen.getByLabelText('Delay')).toBeTruthy();

    const action = screen.getByRole('group', { name: 'Action' });
    await user.click(
      within(action).getByRole('button', { name: 'Open overlay' }),
    );
    await waitFor(() =>
      expect(prototypeOf('button')!.interactions[0]!.action).toMatchObject({
        kind: 'open-overlay',
        frameId: 'detail',
        position: 'center',
        closeOnOutsideClick: true,
      }),
    );
    expect(
      within(action).getByRole('button', {
        name: 'Open overlay',
        pressed: true,
      }),
    ).toBeTruthy();
    const position = screen.getByRole('group', { name: 'Overlay position' });
    await user.click(within(position).getByRole('button', { name: 'Bottom' }));
    await user.click(
      screen.getByRole('checkbox', { name: 'Closes on a click outside' }),
    );
    await choose(user, 'Destination', 'Home');

    // The animation sits behind a disclosure that starts closed.
    expect(screen.queryByRole('combobox', { name: 'Animation' })).toBeNull();
    await openAnimation(user);
    await choose(user, 'Animation', 'Slide in');
    const direction = await screen.findByRole('group', { name: 'Direction' });
    // Switching to a moving animation enters from the right by default.
    expect(
      within(direction).getByRole('button', {
        name: 'From right',
        pressed: true,
      }),
    ).toBeTruthy();
    await user.click(
      within(direction).getByRole('button', { name: 'From bottom' }),
    );
    await choose(user, 'Easing', 'Linear');

    await waitFor(() =>
      expect(prototypeOf('button')!.interactions[0]!.action).toEqual({
        kind: 'open-overlay',
        frameId: 'home',
        position: 'bottom',
        closeOnOutsideClick: false,
        transition: {
          kind: 'slide-in',
          direction: 'down',
          durationMs: 300,
          easing: 'linear',
        },
      }),
    );
    expect(
      screen.getByRole('button', { name: /^Animation/ }).textContent,
    ).toContain('Slide in · 300 ms');

    await user.click(
      within(screen.getByRole('group', { name: 'Action' })).getByRole(
        'button',
        {
          name: 'Back',
        },
      ),
    );
    await waitFor(() =>
      expect(prototypeOf('button')!.interactions[0]!.action).toEqual({
        kind: 'back',
      }),
    );
    expect(screen.queryByRole('combobox', { name: 'Destination' })).toBeNull();
  });

  it('lists only top-level frames as destinations', async () => {
    const { user } = await renderSection(['button']);
    await user.click(screen.getByRole('button', { name: 'Add interaction' }));
    await findRow('On click → Detail');
    await user.click(screen.getByRole('combobox', { name: 'Destination' }));
    const options = screen
      .getAllByRole('option')
      .map((option) => option.textContent?.trim());
    expect(options).toEqual(['Home', 'Detail', 'Chip']);
  });

  it('opens the focused interaction, and opening a row focuses it', async () => {
    const { user, graph } = await renderSection(['button']);
    act(() =>
      graph.updateComponent('button', 'prototype', {
        interactions: [
          { id: 'one', trigger: { kind: 'click' }, action: { kind: 'back' } },
          {
            id: 'two',
            trigger: { kind: 'click' },
            action: { kind: 'close-overlay' },
          },
        ],
      }),
    );
    const back = await findRow('On click → Back');
    const close = await findRow('On click → Close overlay');
    // Focus set elsewhere (a connection clicked on the canvas) opens its row.
    act(() =>
      usePrototypeFocusStore
        .getState()
        .focus({ nodeId: 'button', interactionId: 'two' }),
    );
    expect(within(close).getByRole('button', { expanded: true })).toBeTruthy();
    expect(within(back).getByRole('button', { expanded: false })).toBeTruthy();
    // Opening another row moves the focus; one row is open at a time.
    await user.click(within(back).getByRole('button', { expanded: false }));
    expect(usePrototypeFocusStore.getState().focused).toEqual({
      nodeId: 'button',
      interactionId: 'one',
    });
    expect(within(close).getByRole('button', { expanded: false })).toBeTruthy();
    // Closing it clears the focus.
    await user.click(within(back).getByRole('button', { expanded: true }));
    expect(usePrototypeFocusStore.getState().focused).toBeNull();
    // Focus on another layer's interaction opens nothing here.
    act(() =>
      usePrototypeFocusStore
        .getState()
        .focus({ nodeId: 'chip', interactionId: 'one' }),
    );
    expect(within(back).getByRole('button', { expanded: false })).toBeTruthy();
  });

  it('removes an interaction from its row', async () => {
    const { user, prototypeOf } = await renderSection(['button']);
    await user.click(screen.getByRole('button', { name: 'Add interaction' }));
    await user.click(
      await screen.findByRole('button', {
        name: 'Remove interaction: On click → Detail',
      }),
    );
    await waitFor(() => expect(prototypeOf('button')).toBeUndefined());
  });

  it('marks a connection whose screen is gone', async () => {
    const { user, graph } = await renderSection(['button']);
    await user.click(screen.getByRole('button', { name: 'Add interaction' }));
    await findRow('On click → Detail');
    act(() => graph.removeNode('detail'));
    expect(await findRow('On click → Missing frame')).toBeTruthy();
  });

  it('says what the selection is and which screen it sits on', async () => {
    await renderSection(['button']);
    expect(screen.getByText('in Home')).toBeTruthy();
    cleanup();
    await renderSection(['home']);
    expect(screen.getByText('Screen')).toBeTruthy();
  });

  it('starts, renames and stops a flow on a screen only', async () => {
    const { user, prototypeOf } = await renderSection(['home']);
    await user.click(
      screen.getByRole('checkbox', { name: 'Start a flow here' }),
    );
    await waitFor(() =>
      expect(prototypeOf('home')!.flowStart).toEqual({ name: 'Flow 1' }),
    );
    const name = screen.getByLabelText('Flow name');
    await user.clear(name);
    await user.type(name, 'Onboarding{Enter}');
    await waitFor(() =>
      expect(prototypeOf('home')!.flowStart).toEqual({ name: 'Onboarding' }),
    );
    await user.click(
      screen.getByRole('checkbox', { name: 'Start a flow here' }),
    );
    await waitFor(() => expect(prototypeOf('home')).toBeUndefined());
  });

  it('offers no flow start on a nested layer', async () => {
    await renderSection(['button']);
    expect(
      screen.queryByRole('checkbox', { name: 'Start a flow here' }),
    ).toBeNull();
  });

  it('edits an instance like any layer: its interactions are its own', async () => {
    const { user, prototypeOf } = await renderSection(['chip']);
    expect(screen.queryByText(INSIDE_INSTANCE_MESSAGE)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add interaction' }));
    await waitFor(() =>
      expect(prototypeOf('chip')?.interactions).toMatchObject([
        {
          trigger: { kind: 'click' },
          action: { kind: 'navigate', frameId: 'detail' },
        },
      ]),
    );
    // A second add keeps the first: an edit starts from the instance's own list.
    await user.click(screen.getByRole('button', { name: 'Add interaction' }));
    await waitFor(() =>
      expect(prototypeOf('chip')?.interactions).toHaveLength(2),
    );
    expect(prototypeOf('variant')).toBeUndefined();
  });

  it('says a layer inside an instance runs no interactions, and offers no edit', async () => {
    await renderWithDoc(
      <TargetsHarness
        targets={[
          {
            kind: 'instance-layer',
            instanceId: 'chip',
            layerPath: [LABEL_LAYER],
          },
        ]}
      />,
      { setup: (doc) => seed(attachLiveTestScene(doc).sceneGraph) },
    );
    expect(await screen.findByText(INSIDE_INSTANCE_MESSAGE)).toBeTruthy();
    expect(
      screen.queryByText('Interactions are edited on the component.'),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add interaction' }),
    ).toBeNull();
    expect(screen.queryByRole('group', { name: /→/ })).toBeNull();
  });

  it('the tab does not re-render for an edit elsewhere on the page, only when a screen changes', async () => {
    let renders = 0;
    let selection: ReturnType<typeof createPropertyPanelSelection> | null =
      null;
    function Probe() {
      renders++;
      usePrototypeInteractions(selection!);
      return null;
    }
    const { doc } = await renderWithDoc(<Probe />, {
      setup: (doc) => {
        seed(attachLiveTestScene(doc).sceneGraph);
        selection = createPropertyPanelSelection([
          resolveTestSceneTarget(doc, nodeSceneTarget('button')),
        ]);
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const settled = renders;
    act(() => graph.updateComponent('detail', 'transform', { x: 900 }));
    act(() => graph.updateComponent('button', 'transform', { x: 5 }));
    expect(renders).toBe(settled);
    act(() => graph.updateNode('detail', { name: 'Details' }));
    expect(renders).toBe(settled + 1);
  });

  it('offers a multi-selection its first layer', async () => {
    const { user } = await renderSection(['button', 'detail']);
    expect(screen.getByText(MULTI_SELECTION_MESSAGE)).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Select first layer' }),
    );
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['button']);
  });
});

function ModeHarness() {
  const { mode, setMode } = usePropertiesPanelMode();
  return (
    <>
      <PropertiesModeSwitch mode={mode} onChange={setMode} />
      <output aria-label='Current mode'>{mode}</output>
    </>
  );
}

describe('PropertiesModeSwitch', () => {
  it('switches the panel between Design and Prototype', async () => {
    const { user } = await renderWithDoc(<ModeHarness />);
    expect(
      screen.getByRole('button', { name: 'Design', pressed: true }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Prototype' }));
    expect(screen.getByLabelText('Current mode').textContent).toBe('prototype');
    await user.click(screen.getByRole('button', { name: 'Design' }));
    expect(screen.getByLabelText('Current mode').textContent).toBe('design');
  });
});
