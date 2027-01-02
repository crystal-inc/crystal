import assert from 'node:assert/strict';
import test from 'node:test';

import type {
  BoundsDragOptions,
  ClickOptions,
  DragDestination,
  GestureOptions,
  HeldPointerGesture,
  Input,
  Point,
  Rect,
  RelativePoint,
  WheelOptions,
} from '../../../harness/core/input/input.ts';
import type { ControlElement } from '../../../harness/core/input/controlActivation.ts';
import type { CanvasHarness } from '../../../harness/editor/canvas.ts';
import type { ContextMenuHarness } from '../../../harness/editor/contextMenu.ts';
import type { CreationTool } from '../../../harness/editor/creation.ts';
import type { DialogHarness } from '../../../harness/editor/dialog.ts';
import type { EditorHarness } from '../../../harness/editor/editor.ts';
import type { EditorHandle } from '../../../harness/editor/handles.ts';
import type { EditorNode } from '../../../harness/editor/node.ts';
import type { PointerTargetActions } from '../../../harness/editor/pointerTarget.ts';
import type { PropertyControl } from '../../../harness/editor/properties.ts';
import type { SelectionSnapshot } from '../../../harness/editor/selection.ts';
import type {
  AppearanceCollectionControl,
  AppearanceCollectionKind,
} from '../../../harness/editor/appearanceCollections.ts';
import type { TextEditorHarness } from '../../../harness/editor/text.ts';
import type { Harness } from '../../../harness/index.ts';

type AssertTrue<Value extends true> = Value;
type Exact<Actual, Expected> =
  (<Value>() => Value extends Actual ? 1 : 2) extends <
    Value,
  >() => Value extends Expected ? 1 : 2
    ? true
    : false;

type CommonKeys = AssertTrue<
  Exact<
    keyof PointerTargetActions,
    | 'movePointerTo'
    | 'click'
    | 'doubleClick'
    | 'rightClick'
    | 'longPress'
    | 'drag'
    | 'dragBy'
    | 'beginDragBy'
    | 'dragThrough'
    | 'dragAndCancel'
    | 'wheel'
  >
>;
type CommonBeginDragBy = AssertTrue<
  Exact<
    PointerTargetActions['beginDragBy'],
    (delta: Point, options?: GestureOptions) => Promise<HeldPointerGesture>
  >
>;
type CommonMove = AssertTrue<
  Exact<
    PointerTargetActions['movePointerTo'],
    (at?: RelativePoint) => Promise<void>
  >
>;
type CommonClick = AssertTrue<
  Exact<
    PointerTargetActions['click'],
    (options?: ClickOptions) => Promise<void>
  >
>;
type CommonDoubleClick = AssertTrue<
  Exact<
    PointerTargetActions['doubleClick'],
    (options?: ClickOptions) => Promise<void>
  >
>;
type CommonRightClick = AssertTrue<
  Exact<
    PointerTargetActions['rightClick'],
    (options?: ClickOptions) => Promise<void>
  >
>;
type CommonLongPress = AssertTrue<
  Exact<
    PointerTargetActions['longPress'],
    (options?: ClickOptions) => Promise<void>
  >
>;
type CommonDrag = AssertTrue<
  Exact<
    PointerTargetActions['drag'],
    (options: Omit<BoundsDragOptions, 'bounds'>) => Promise<void>
  >
>;
type CommonDragBy = AssertTrue<
  Exact<
    PointerTargetActions['dragBy'],
    (delta: Point, options?: GestureOptions) => Promise<void>
  >
>;
type CommonDragThrough = AssertTrue<
  Exact<
    PointerTargetActions['dragThrough'],
    (
      points: readonly RelativePoint[],
      options?: GestureOptions,
    ) => Promise<void>
  >
>;
type CommonDragAndCancel = AssertTrue<
  Exact<
    PointerTargetActions['dragAndCancel'],
    (destination: DragDestination, options?: GestureOptions) => Promise<void>
  >
>;
type CommonWheel = AssertTrue<
  Exact<PointerTargetActions['wheel'], (options: WheelOptions) => Promise<void>>
>;

type HarnessKeys = AssertTrue<
  Exact<
    keyof Harness,
    | 'app'
    | 'automationProfile'
    | 'clipboard'
    | 'editor'
    | 'input'
    | 'target'
    | 'execution'
  >
>;
type HarnessInput = AssertTrue<Exact<Harness['input'], Input>>;
type PrepareScenarioAcceptsSelectionTransforms = AssertTrue<
  'selection-transforms' extends Parameters<
    Harness['app']['prepareScenario']
  >[0]
    ? true
    : false
>;
type EditorKeys = AssertTrue<
  Exact<
    keyof EditorHarness,
    | 'canvas'
    | 'contextMenu'
    | 'node'
    | 'handle'
    | 'property'
    | 'dialog'
    | 'appearance'
    | 'selectLayerPath'
    | 'addLayerPathToSelection'
    | 'dragLayerPath'
    | 'layerTreeOrder'
    | 'renameSelectedLayer'
    | 'selectPage'
    | 'selectedNames'
    | 'waitForSelectedNames'
    | 'selectionSnapshot'
    | 'waitForSelectionChange'
    | 'position'
    | 'waitForPosition'
    | 'zoomLabel'
    | 'selectTool'
    | 'setPanels'
    | 'clickCanvas'
    | 'dragCanvas'
    | 'text'
  >
>;
type CanvasSurface = AssertTrue<Exact<EditorHarness['canvas'], CanvasHarness>>;
type ContextMenuSurface = AssertTrue<
  Exact<EditorHarness['contextMenu'], ContextMenuHarness>
>;
type ContextMenuKeys = AssertTrue<
  Exact<
    keyof ContextMenuHarness,
    'openOn' | 'itemLabels' | 'submenuLabels' | 'select' | 'dismiss'
  >
>;
type ContextMenuOpenOn = AssertTrue<
  Exact<
    ContextMenuHarness['openOn'],
    (control: ControlElement) => Promise<void>
  >
>;
type ContextMenuSelect = AssertTrue<
  Exact<
    ContextMenuHarness['select'],
    (path: readonly string[]) => Promise<void>
  >
>;
type ContextMenuSubmenuLabels = AssertTrue<
  Exact<
    ContextMenuHarness['submenuLabels'],
    (trigger: string) => Promise<readonly string[]>
  >
>;
type TextSurface = AssertTrue<Exact<EditorHarness['text'], TextEditorHarness>>;
type TextKeys = AssertTrue<
  Exact<
    keyof TextEditorHarness,
    | 'waitForActive'
    | 'waitForInactive'
    | 'content'
    | 'waitForContent'
    | 'type'
    | 'placeCursor'
    | 'waitForRange'
    | 'selectRange'
    | 'dragSelect'
    | 'moveCursor'
    | 'selectAll'
    | 'deleteSelection'
    | 'caretVisible'
    | 'selectionVisible'
  >
>;
type NodeReturn = AssertTrue<
  Exact<ReturnType<EditorHarness['node']>, Promise<EditorNode>>
>;
type HandleReturn = AssertTrue<
  Exact<ReturnType<EditorHarness['handle']>, Promise<EditorHandle>>
>;
type PropertyReturn = AssertTrue<
  Exact<ReturnType<EditorHarness['property']>, Promise<PropertyControl>>
>;
type DialogReturn = AssertTrue<
  Exact<EditorHarness['dialog'], (title: string) => DialogHarness>
>;
type DialogKeys = AssertTrue<
  Exact<
    keyof DialogHarness,
    'property' | 'group' | 'waitForOpen' | 'waitForClosed'
  >
>;
/**
 * A scoped lookup answers with the SAME control the document-scoped one does.
 * That identity is the point, so a spec reads the same either way.
 */
type DialogPropertyReturn = AssertTrue<
  Exact<DialogHarness['property'], EditorHarness['property']>
>;
type AppearanceReturn = AssertTrue<
  Exact<
    EditorHarness['appearance'],
    (kind: AppearanceCollectionKind) => AppearanceCollectionControl
  >
>;
type RenameSelectedLayer = AssertTrue<
  Exact<EditorHarness['renameSelectedLayer'], (name: string) => Promise<void>>
>;
type SelectPage = AssertTrue<
  Exact<EditorHarness['selectPage'], (name: string) => Promise<void>>
>;
type SelectedReturn = AssertTrue<
  Exact<ReturnType<EditorHarness['selectedNames']>, Promise<readonly string[]>>
>;
type WaitForSelectedReturn = AssertTrue<
  Exact<
    EditorHarness['waitForSelectedNames'],
    (expected: readonly string[]) => Promise<void>
  >
>;
type SelectionSnapshotReturn = AssertTrue<
  Exact<
    ReturnType<EditorHarness['selectionSnapshot']>,
    Promise<SelectionSnapshot>
  >
>;
type WaitForSelectionChange = AssertTrue<
  Exact<
    EditorHarness['waitForSelectionChange'],
    (previous: SelectionSnapshot) => Promise<void>
  >
>;
type PositionReturn = AssertTrue<
  Exact<ReturnType<EditorHarness['position']>, Promise<Point>>
>;
type WaitReturn = AssertTrue<
  Exact<ReturnType<EditorHarness['waitForPosition']>, Promise<void>>
>;
type SelectTool = AssertTrue<
  Exact<EditorHarness['selectTool'], (tool: CreationTool) => Promise<void>>
>;
type SetPanels = AssertTrue<
  Exact<EditorHarness['setPanels'], (state: 'open' | 'closed') => Promise<void>>
>;
type ClickCanvas = AssertTrue<
  Exact<EditorHarness['clickCanvas'], (point: Point) => Promise<void>>
>;
type DragCanvas = AssertTrue<
  Exact<EditorHarness['dragCanvas'], (from: Point, to: Point) => Promise<void>>
>;

type NodeKeys = AssertTrue<
  Exact<keyof EditorNode, 'bounds' | 'localSize' | keyof PointerTargetActions>
>;
type HandleKeys = AssertTrue<
  Exact<keyof EditorHandle, 'bounds' | keyof PointerTargetActions>
>;
type CanvasKeys = AssertTrue<
  Exact<
    keyof CanvasHarness,
    | 'bounds'
    | 'point'
    | 'waitForNodeCount'
    | 'matchVisual'
    | 'captureEvidence'
    | 'capturePng'
    | 'captureRectPng'
    | 'captureNodePng'
    | 'nodePixel'
    | 'waitForNodePixel'
    | 'canvasPixel'
    | 'pointPixel'
    | 'rectPixel'
    | 'waitForRectPixel'
    | keyof PointerTargetActions
  >
>;
type NodeBounds = AssertTrue<Exact<EditorNode['bounds'], () => Promise<Rect>>>;
type HandleBounds = AssertTrue<
  Exact<EditorHandle['bounds'], () => Promise<Rect>>
>;
type CanvasBounds = AssertTrue<
  Exact<CanvasHarness['bounds'], () => Promise<Rect>>
>;
type NodeActions = AssertTrue<
  Exact<Pick<EditorNode, keyof PointerTargetActions>, PointerTargetActions>
>;
type HandleActions = AssertTrue<
  Exact<Pick<EditorHandle, keyof PointerTargetActions>, PointerTargetActions>
>;
type CanvasActions = AssertTrue<
  Exact<Pick<CanvasHarness, keyof PointerTargetActions>, PointerTargetActions>
>;
type CanvasPoint = AssertTrue<
  Exact<CanvasHarness['point'], (relative?: RelativePoint) => Promise<Point>>
>;
type CanvasWaitForNodeCount = AssertTrue<
  Exact<
    CanvasHarness['waitForNodeCount'],
    (name: string, expected: number) => Promise<void>
  >
>;
type CanvasVisual = AssertTrue<
  Exact<CanvasHarness['matchVisual'], (tag: string) => Promise<void>>
>;
type CanvasEvidence = AssertTrue<
  Exact<CanvasHarness['captureEvidence'], (tag: string) => Promise<void>>
>;
const PUBLIC_SURFACE_PROOF: readonly [
  CommonKeys,
  CommonMove,
  CommonClick,
  CommonDoubleClick,
  CommonRightClick,
  CommonLongPress,
  CommonDrag,
  CommonDragBy,
  CommonBeginDragBy,
  CommonDragThrough,
  CommonDragAndCancel,
  CommonWheel,
  HarnessKeys,
  HarnessInput,
  PrepareScenarioAcceptsSelectionTransforms,
  EditorKeys,
  CanvasSurface,
  ContextMenuSurface,
  ContextMenuKeys,
  ContextMenuOpenOn,
  ContextMenuSelect,
  ContextMenuSubmenuLabels,
  TextSurface,
  TextKeys,
  NodeReturn,
  HandleReturn,
  PropertyReturn,
  DialogReturn,
  DialogKeys,
  DialogPropertyReturn,
  AppearanceReturn,
  RenameSelectedLayer,
  SelectPage,
  SelectedReturn,
  WaitForSelectedReturn,
  SelectionSnapshotReturn,
  WaitForSelectionChange,
  PositionReturn,
  WaitReturn,
  SelectTool,
  SetPanels,
  ClickCanvas,
  DragCanvas,
  NodeKeys,
  HandleKeys,
  CanvasKeys,
  NodeBounds,
  HandleBounds,
  CanvasBounds,
  NodeActions,
  HandleActions,
  CanvasActions,
  CanvasPoint,
  CanvasWaitForNodeCount,
  CanvasVisual,
  CanvasEvidence,
] = Array.from({ length: 56 }, () => true) as never;

test('public editor API exposes one exact physical surface and typed actions', () => {
  assert.equal(PUBLIC_SURFACE_PROOF.length, 56);
  assert.equal(PUBLIC_SURFACE_PROOF.every(Boolean), true);
});
