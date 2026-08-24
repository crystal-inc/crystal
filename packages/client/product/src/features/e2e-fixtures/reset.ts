import { setInternalClipboard } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  type BaseNode,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { getCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  clearLocalPresence,
  presenceProvider,
} from '@/features/editor/core/engine/presenceProvider';
import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';
import { getCanvasReservedRect } from '@/features/editor/core/stores/canvasViewportSize';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import {
  awaitWorkspaceActionsIdle,
  runWorkspaceAction,
} from '@/features/editor/core/workspace/workspaceActions';
import { cancelCurrentLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { useTextEditMode } from '@/features/text-editor/editMode';
import {
  E2EResetCoordinator,
  type E2EResetDependencies,
} from './resetCoordinator';
import { E2E_SCENARIOS, type E2EScenarioEntry } from './scenarioCatalog';
import {
  rebuildE2EScenario,
  sceneFingerprint,
  tokenDomainFingerprint,
  type RebuiltE2EScenario,
} from './scenarioWorkspace';
import { clearE2EExternalClipboardPayload } from './externalClipboardTransport';
import { surfaceViewportForReservedCanvas } from './viewportCoordinates';

const CANONICAL_SUBTOOLS = {
  move: 'move',
  frame: 'frame',
  shapes: 'rect',
  pen: 'pen',
} as const;

function makeBootId(): string {
  return `e2e-boot-${globalThis.crypto?.randomUUID?.() ?? String(Date.now())}`;
}

function requireDoc(): WorkspaceDoc {
  const doc = getCurrentDoc();
  if (!doc) throw new Error('E2E reset requires a mounted workspace document');
  return doc;
}

async function rebuildScenario(
  doc: WorkspaceDoc,
  entry: E2EScenarioEntry,
): Promise<RebuiltE2EScenario> {
  return runWorkspaceAction(doc, 'Prepare E2E scenario', (mutation) => {
    return rebuildE2EScenario(doc, mutation, entry);
  });
}

function resetEditorStorageBaseline(): void {
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarView);
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.inspectorWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.inspectorCollapsed);
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarCollapsed);
  editorStorage.set(
    EDITOR_STORAGE_KEYS.canvasPreferences,
    DEFAULT_CANVAS_PREFERENCES,
  );
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);

  // The mirror is the E2E transport itself, so its per-editor preference is
  // intentionally part of the E2E baseline rather than removed.
  useCanvasAccessibilityStore.getState().setEnabled(true);
}

function clearSessionState(): void {
  creationPropertyMemory.resetAll();
  globalThis.sessionStorage.clear();
}

function textCreationPropertiesEqual(
  left: TextCreationProperties,
  right: TextCreationProperties,
): boolean {
  const lineHeightEqual =
    left.lineHeight.unit === right.lineHeight.unit &&
    (left.lineHeight.unit === 'auto' ||
      (right.lineHeight.unit !== 'auto' &&
        left.lineHeight.value === right.lineHeight.value));
  const letterSpacingEqual =
    left.letterSpacing.unit === right.letterSpacing.unit &&
    left.letterSpacing.value === right.letterSpacing.value;

  return (
    left.fontFamily === right.fontFamily &&
    left.fontWeight === right.fontWeight &&
    left.fontSize === right.fontSize &&
    lineHeightEqual &&
    letterSpacingEqual &&
    left.horizontalAlignment === right.horizontalAlignment &&
    left.verticalAlignment === right.verticalAlignment
  );
}

async function resetTransientState(
  doc: WorkspaceDoc,
  entry: E2EScenarioEntry,
  rebuilt: RebuiltE2EScenario,
): Promise<void> {
  resetSelectionState();
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: { ...CANONICAL_SUBTOOLS },
    pendingDrop: null,
  });
  useFrameLockStore.setState({ locks: new Map() });
  useAiModeStore.getState().setAiActive(false);
  useActivePageStore.getState().setActivePageId(rebuilt.activePageId);
  useViewportStore.getState().cancelAnimation();
  useViewportStore
    .getState()
    .setViewport(
      surfaceViewportForReservedCanvas(entry.viewport, getCanvasReservedRect()),
    );
  getCurrentLocalScene()?.clearAll();
  clearLocalPresence();
  setInternalClipboard([]);
  clearE2EExternalClipboardPayload();
  doc.undo.clear();
}

function resetSelectionState(): void {
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
    dropTargetFrameId: null,
    editingPathId: null,
  });
}

function cancelTransientState(): void {
  useTextEditMode.getState().unmount();
  useEditingStore.getState().exitEditingSilently();
  cancelCurrentLiveEditSession();
  // Clear the old scenario selection before rebuilding its scene. Scene
  // pruning intentionally uses the public selection API, which captures
  // user-driven selections; leaving ids here would turn reset teardown into
  // a sequence of artificial sticky-property captures.
  resetSelectionState();
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function isProjectedNode(graph: SceneGraphLike, candidate: BaseNode): boolean {
  let node: BaseNode | undefined = candidate;
  while (node) {
    if (!node.components.appearance.visible) return false;
    node = node.parentId ? graph.getNode(node.parentId) : undefined;
  }
  return true;
}

async function waitForAccessibilityProjection(
  doc: WorkspaceDoc,
  activePageId: string,
): Promise<void> {
  const page = doc.getPage(activePageId);
  if (!page) throw new Error('E2E active scenario page no longer exists');
  const graph = page.sceneGraph;
  const expectedNames = new Set(
    [...graph.getAllNodes().values()]
      .filter((node) => isProjectedNode(graph, node))
      .map((node) => node.name),
  );
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const scene = document.querySelector<HTMLElement>(
      '[data-canvas-accessibility-scene]',
    );
    const names = new Set(
      [...(scene?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])]
        .map((element) => element.getAttribute('aria-label'))
        .filter((name): name is string => name !== null),
    );
    const complete =
      scene?.getAttribute('aria-busy') !== 'true' &&
      names.size === expectedNames.size &&
      [...expectedNames].every((name) => names.has(name));
    if (complete) return;
    await nextFrame();
  }
  throw new Error(
    'Canvas accessibility projection did not reach fixture baseline',
  );
}

function validateBaseline(
  doc: WorkspaceDoc,
  entry: E2EScenarioEntry,
  rebuilt: RebuiltE2EScenario | null,
  sessionStorage: 'clear' | 'preserve',
): void {
  if (!rebuilt) {
    throw new Error('E2E reset has no rebuilt scenario snapshot');
  }
  const pages = doc.getPages();
  if (pages.length !== entry.pages.length) {
    throw new Error(
      `E2E scenario "${entry.id}" has ${pages.length} pages instead of ${entry.pages.length}`,
    );
  }
  for (const [index, definition] of entry.pages.entries()) {
    const page = pages[index];
    const expectedId = rebuilt.pageIds.get(definition.key);
    const expectedFingerprint = rebuilt.sceneFingerprints.get(definition.key);
    const actualFingerprint = page
      ? sceneFingerprint(page.sceneGraph)
      : undefined;
    if (
      !page ||
      page.id !== expectedId ||
      page.name !== definition.name ||
      expectedFingerprint === undefined ||
      actualFingerprint !== expectedFingerprint
    ) {
      const fingerprintDetail =
        expectedFingerprint !== undefined && actualFingerprint !== undefined
          ? firstFingerprintDifference(expectedFingerprint, actualFingerprint)
          : 'fingerprint unavailable';
      throw new Error(
        `E2E scenario "${entry.id}" differs from its rebuilt page ${JSON.stringify(definition.key)} (${fingerprintDetail})`,
      );
    }
  }
  const tokenFingerprint = tokenDomainFingerprint(doc.tokenStore);
  if (tokenFingerprint !== rebuilt.tokenFingerprint) {
    throw new Error(
      `E2E reset left a Token domain the scenario did not build: ${tokenFingerprint} instead of ${rebuilt.tokenFingerprint}`,
    );
  }
  if (useActivePageStore.getState().activePageId !== rebuilt.activePageId) {
    throw new Error('E2E reset left a non-canonical active page');
  }
  if (!getCurrentLocalScene()?.isEmpty()) {
    throw new Error('E2E reset left LocalScene overlay state');
  }
  const selection = useSelectionStore.getState();
  if (
    selection.selection.targets.size !== 0 ||
    selection.dropTargetFrameId !== null ||
    selection.editingPathId !== null
  ) {
    throw new Error('E2E reset left selection or pointer state');
  }
  // Hover is not state the reset carries — it is what the pointer is over RIGHT
  // NOW. The pointer does not move when a scenario is rebuilt (it is wherever
  // the last gesture left it, which for the reset control is the corner of the
  // canvas), so the renderer legitimately re-derives a hover on the fresh scene
  // and the reset cannot make it null. What WOULD be leftover is a hover naming
  // a node the rebuilt scenario does not contain.
  const hovered = selection.hoveredTarget;
  const hoveredRootId =
    hovered?.kind === 'node' ? hovered.nodeId : hovered?.instanceId;
  if (
    hoveredRootId !== undefined &&
    !pages.some((page) => page.sceneGraph.getNode(hoveredRootId))
  ) {
    throw new Error(
      `E2E reset left a hover on ${JSON.stringify(hoveredRootId)}, which the rebuilt scenario does not contain`,
    );
  }
  const tool = useToolStore.getState();
  if (
    tool.activeTool !== 'move' ||
    tool.pendingDrop !== null ||
    Object.entries(CANONICAL_SUBTOOLS).some(
      ([key, value]) => tool.activeSubTools[key] !== value,
    )
  ) {
    throw new Error('E2E reset left a non-canonical tool state');
  }
  const editing = useEditingStore.getState();
  if (
    editing.nodeId !== null ||
    editing.cursorPos !== 0 ||
    editing.selectionStart !== null ||
    editing.selectionEnd !== null ||
    editing.lastEntrySource !== null ||
    editing.pendingTextCreationProperties !== null ||
    editing.pendingTextEntrySelection !== null
  ) {
    throw new Error('E2E reset left text editing state');
  }
  const viewport = useViewportStore.getState();
  const expectedViewport = surfaceViewportForReservedCanvas(
    entry.viewport,
    getCanvasReservedRect(),
  );
  if (
    viewport.x !== expectedViewport.x ||
    viewport.y !== expectedViewport.y ||
    viewport.scale !== expectedViewport.scale
  ) {
    throw new Error('E2E reset left a non-canonical viewport');
  }
  if (useFrameLockStore.getState().locks.size !== 0) {
    throw new Error('E2E reset left frame locks');
  }
  if (useAiModeStore.getState().aiActive) {
    throw new Error('E2E reset left AI mode active');
  }
  if (
    presenceProvider.getLocalPresence() !== null ||
    presenceProvider.getKeyedPresences().has('local')
  ) {
    throw new Error('E2E reset left local presence');
  }
  if (
    JSON.stringify(useCanvasPreferencesStore.getState().background) !==
    JSON.stringify(DEFAULT_CANVAS_PREFERENCES.background)
  ) {
    throw new Error('E2E reset left non-canonical canvas preferences');
  }
  if (!useCanvasAccessibilityStore.getState().enabled) {
    throw new Error('E2E reset disabled the accessibility projection');
  }
  if (sessionStorage === 'clear') {
    if (
      !textCreationPropertiesEqual(
        creationPropertyMemory.get('text'),
        DEFAULT_TEXT_CREATION_PROPERTIES,
      )
    ) {
      throw new Error('E2E reset left non-canonical text creation properties');
    }
    if (globalThis.sessionStorage.length !== 0) {
      throw new Error('E2E reset left session storage entries');
    }
  }
  if (doc.undo.canUndo() || doc.undo.canRedo()) {
    throw new Error('E2E reset left undo or redo history');
  }
  if (useRendererStatusStore.getState().status.kind !== 'ready') {
    throw new Error('E2E reset completed while the renderer was not ready');
  }
}

function firstFingerprintDifference(expected: string, actual: string): string {
  const sharedLength = Math.min(expected.length, actual.length);
  let index = 0;
  while (index < sharedLength && expected[index] === actual[index]) {
    index += 1;
  }
  const contextStart = Math.max(0, index - 80);
  const contextEnd = index + 160;
  return [
    `first fingerprint difference at character ${index}`,
    `expected ${JSON.stringify(expected.slice(contextStart, contextEnd))}`,
    `actual ${JSON.stringify(actual.slice(contextStart, contextEnd))}`,
  ].join('; ');
}

let activeEngine: ReturnType<typeof getCurrentCanvasEngine> = null;
let rebuiltScenario: RebuiltE2EScenario | null = null;
const bootId = makeBootId();

const dependencies: E2EResetDependencies = {
  bootId,
  getEngineId() {
    const engine = getCurrentCanvasEngine();
    if (!engine) throw new Error('E2E reset requires a mounted canvas engine');
    return engine.id;
  },
  now: () => performance.now(),
  async beginReset() {
    const engine = getCurrentCanvasEngine();
    if (!engine) throw new Error('E2E reset requires a mounted canvas engine');
    activeEngine = engine;
    await engine.beginReset();
  },
  waitForActionsIdle: () => awaitWorkspaceActionsIdle(requireDoc()),
  cancelTransient: cancelTransientState,
  async rebuildScenario(request) {
    rebuiltScenario = null;
    rebuiltScenario = await rebuildScenario(
      requireDoc(),
      E2E_SCENARIOS[request.scenarioId],
    );
  },
  resetTransient(request) {
    if (!rebuiltScenario) {
      throw new Error('E2E reset did not rebuild a scenario');
    }
    return resetTransientState(
      requireDoc(),
      {
        ...E2E_SCENARIOS[request.scenarioId],
        viewport: request.viewport,
      },
      rebuiltScenario,
    );
  },
  resetStorage(request) {
    if (request.sessionStorage === 'clear') clearSessionState();
    resetEditorStorageBaseline();
  },
  async settleRenderer() {
    if (!activeEngine) throw new Error('E2E reset engine was not frozen');
    activeEngine.resync();
    return activeEngine.settleApplied();
  },
  waitForAccessibility() {
    if (!rebuiltScenario) {
      throw new Error('E2E reset did not rebuild a scenario');
    }
    return waitForAccessibilityProjection(
      requireDoc(),
      rebuiltScenario.activePageId,
    );
  },
  validate(request) {
    validateBaseline(
      requireDoc(),
      {
        ...E2E_SCENARIOS[request.scenarioId],
        viewport: request.viewport,
      },
      rebuiltScenario,
      request.sessionStorage,
    );
  },
  endReset() {
    activeEngine?.endReset();
    activeEngine = null;
  },
};

export const resetCoordinator = new E2EResetCoordinator(dependencies);
