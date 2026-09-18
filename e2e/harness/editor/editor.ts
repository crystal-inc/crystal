import { browser } from '@wdio/globals';

import type { ExecutionContext } from '../../config/executionProfile.ts';
import {
  findAllByAccessibleName,
  findAllElements,
  isRetryableElementLookupError,
  readAccessibleName,
} from '../core/accessibility/element.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { Input, Point } from '../core/input/input.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from '../core/wait.ts';
import { createEditorCanvas, type CanvasHarness } from './canvas.ts';
import {
  createContextMenu,
  type ContextMenuHarness,
} from './contextMenu.ts';
import { createCreationActions, type CreationActions } from './creation.ts';
import { createDialog, type DialogHarness } from './dialog.ts';
import { createEditorHandle, type EditorHandle } from './handles.ts';
import {
  createLayerActions,
  type LayerDropPlacement,
  type LayerPath,
} from './layers.ts';
import {
  createAppearanceCollectionControl,
  type AppearanceCollectionControl,
  type AppearanceCollectionKind,
} from './appearanceCollections.ts';
import { createEditorNode, type EditorNode } from './node.ts';
import { createPropertyControl, type PropertyControl } from './properties.ts';
import { createPageActions } from './pages.ts';
import {
  readSelectedNames,
  readSelectionSnapshot,
  type SelectionSnapshot,
  waitForSelectionChange,
  waitForSelectedNames,
} from './selection.ts';
import { createTextEditor, type TextEditorHarness } from './text.ts';

export interface EditorHarness extends CreationActions {
  readonly canvas: CanvasHarness;
  readonly contextMenu: ContextMenuHarness;
  readonly text: TextEditorHarness;
  node(name: string): Promise<EditorNode>;
  handle(name: string): Promise<EditorHandle>;
  property(name: string): Promise<PropertyControl>;
  /**
   * The open dialog with this accessible name, as a place to look controls up
   * IN — for when the app shows one name twice at once and the document-scoped
   * `property` above can only call that an ambiguity.
   */
  dialog(title: string): DialogHarness;
  appearance(kind: AppearanceCollectionKind): AppearanceCollectionControl;
  selectLayerPath(path: LayerPath): Promise<void>;
  addLayerPathToSelection(path: LayerPath): Promise<void>;
  dragLayerPath(
    source: LayerPath,
    target: LayerPath,
    placement: LayerDropPlacement,
  ): Promise<void>;
  layerTreeOrder(paths: readonly LayerPath[]): Promise<readonly string[]>;
  renameSelectedLayer(name: string): Promise<void>;
  selectPage(name: string): Promise<void>;
  selectedNames(): Promise<readonly string[]>;
  waitForSelectedNames(expected: readonly string[]): Promise<void>;
  selectionSnapshot(): Promise<SelectionSnapshot>;
  waitForSelectionChange(previous: SelectionSnapshot): Promise<void>;
  position(): Promise<Point>;
  waitForPosition(expected: Point): Promise<void>;
  zoomLabel(): Promise<string>;
}

async function readZoomLabel(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<string> {
  const selector =
    accessibilityAdapterKey(target, automationProfile) === 'web-aria'
      ? '[aria-controls="zoom-panel"]'
      : "-ios predicate string:title BEGINSWITH 'Open view options,' OR title BEGINSWITH 'Close view options,'";
  const matches = await findAllElements<WebdriverIO.Element>(
    browser,
    selector,
  );
  if (matches.length !== 1) {
    throw new Error(
      `Expected one visible zoom control, found ${matches.length}`,
    );
  }
  return readAccessibleName(target, automationProfile, matches[0]!);
}

export function parseVisiblePositionValue(
  axis: 'X' | 'Y',
  value: string,
): number {
  if (value.trim().length === 0) {
    throw new Error(`Visible ${axis} position value is empty`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(
      `Visible ${axis} position value must be finite; received ${JSON.stringify(value)}`,
    );
  }
  return parsed;
}

async function observePosition(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WaitObservation<Point>> {
  let xInputs: readonly WebdriverIO.Element[];
  let yInputs: readonly WebdriverIO.Element[];
  try {
    [xInputs, yInputs] = await Promise.all([
      findAllByAccessibleName(target, automationProfile, 'X', browser),
      findAllByAccessibleName(target, automationProfile, 'Y', browser),
    ]);
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }

  if (xInputs.length > 1 || yInputs.length > 1) {
    throw new Error(
      `Expected one visible position input per axis; found X=${xInputs.length}, Y=${yInputs.length}`,
    );
  }
  const xInput = xInputs[0];
  const yInput = yInputs[0];
  if (xInput === undefined || yInput === undefined) {
    return retryableObservation(
      new Error(
        `Visible position inputs are not materialized; found X=${xInputs.length}, Y=${yInputs.length}`,
      ),
    );
  }

  try {
    const [xValue, yValue] = await Promise.all([
      xInput.getValue(),
      yInput.getValue(),
    ]);
    return observedValue(
      Object.freeze({
        x: parseVisiblePositionValue('X', xValue),
        y: parseVisiblePositionValue('Y', yValue),
      }),
    );
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }
}

async function readPosition(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<Point> {
  const observation = await observePosition(target, automationProfile);
  if (observation.kind === 'retryable') throw observation.error;
  return observation.value;
}

export function createEditor(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
  execution: ExecutionContext,
): EditorHarness {
  const canvas = createEditorCanvas(
    target,
    automationProfile,
    input,
    execution,
  );
  const pageActions = createPageActions(target, automationProfile, input);
  return Object.freeze({
    canvas,
    contextMenu: createContextMenu(target, automationProfile, input),
    text: createTextEditor(target, automationProfile, input),
    ...createCreationActions(target, automationProfile, input, canvas),
    node: (name: string) =>
      createEditorNode(target, automationProfile, input, name),
    handle: (name: string) =>
      createEditorHandle(target, automationProfile, input, name),
    property: (name: string) =>
      createPropertyControl(target, automationProfile, input, name),
    dialog: (title: string) =>
      createDialog(target, automationProfile, input, title),
    appearance: (kind: AppearanceCollectionKind) =>
      createAppearanceCollectionControl(target, automationProfile, input, kind),
    ...createLayerActions(target, automationProfile, input),
    ...pageActions,
    selectedNames: () => readSelectedNames(target, automationProfile),
    waitForSelectedNames: (expected: readonly string[]) =>
      waitForSelectedNames(target, automationProfile, expected),
    selectionSnapshot: () => readSelectionSnapshot(target, automationProfile),
    waitForSelectionChange: (previous: SelectionSnapshot) =>
      waitForSelectionChange(target, automationProfile, previous),
    position: () => readPosition(target, automationProfile),
    async waitForPosition(expected: Point): Promise<void> {
      if (!Number.isFinite(expected.x) || !Number.isFinite(expected.y)) {
        throw new Error('Expected editor position must be finite');
      }
      await waitUntilValue(
        () => observePosition(target, automationProfile),
        (position) => position.x === expected.x && position.y === expected.y,
        { description: `position ${JSON.stringify(expected)}` },
      );
    },
    zoomLabel: () => readZoomLabel(target, automationProfile),
  });
}
