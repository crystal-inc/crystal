import { setInternalClipboard } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  hasComponent,
  textFragmentToPmJson,
  type BaseNode,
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
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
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
import { useTextEditMode } from '@/features/text-editor/editMode';
import {
  E2EResetCoordinator,
  type E2EResetDependencies,
} from './resetCoordinator';
import { e2eResetRegistry } from './resetRegistry';
import {
  FIXTURE_CATALOG,
  type E2EFixtureEntry,
  type E2EFixtureId,
} from './fixtureCatalog';
import { clearPendingE2EClipboardPrecondition } from './E2ECreationSetupControls';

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

function requireCanonicalPage(doc: WorkspaceDoc) {
  const pages = doc.getPages();
  if (pages.length !== 1) {
    throw new Error(
      `E2E cheap reset requires exactly one page; received ${pages.length}`,
    );
  }
  return pages[0]!;
}

function serializeNode(node: BaseNode): unknown {
  const components: Record<string, unknown> = { ...node.components };
  if (hasComponent(node, 'text')) {
    components.text = {
      ...node.components.text,
      doc: textFragmentToPmJson(node.components.text.doc),
    };
  }
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId: node.parentId,
    components,
  };
}

function sceneFingerprint(graph: SceneGraphLike): string {
  return JSON.stringify(
    [...graph.getAllNodes().values()]
      .map(serializeNode)
      .sort((left, right) =>
        JSON.stringify(left).localeCompare(JSON.stringify(right)),
      ),
  );
}

async function rebuildFixture(
  doc: WorkspaceDoc,
  entry: E2EFixtureEntry,
): Promise<string> {
  const page = requireCanonicalPage(doc);
  return runWorkspaceAction(doc, 'Reset E2E fixture', (mutation) => {
    const scene = mutation.scene(page.id);
    for (const rootId of scene.getRootIds()) scene.removeNode(rootId);
    entry.build(scene);
    return sceneFingerprint(scene);
  });
}

function resetEditorStorageBaseline(): void {
  editorStorage.remove(EDITOR_STORAGE_KEYS.leftView);
  editorStorage.remove(EDITOR_STORAGE_KEYS.panelWidth('left'));
  editorStorage.remove(EDITOR_STORAGE_KEYS.panelWidth('right'));
  editorStorage.remove(EDITOR_STORAGE_KEYS.panelsCollapsed);
  editorStorage.remove(EDITOR_STORAGE_KEYS.variablesSurface);
  editorStorage.set(
    EDITOR_STORAGE_KEYS.canvasPreferences,
    DEFAULT_CANVAS_PREFERENCES,
  );
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);

  // The mirror is the E2E transport itself, so its per-editor preference is
  // intentionally part of the E2E baseline rather than removed.
  useCanvasAccessibilityStore.getState().setEnabled(true);
}

function clearSessionStorage(): void {
  globalThis.sessionStorage.clear();
}

async function resetTransientState(
  doc: WorkspaceDoc,
  entry: E2EFixtureEntry,
): Promise<void> {
  useSelectionStore.setState({
    selectedIds: new Set(),
    hoveredId: null,
    dropTargetFrameId: null,
    editingPathId: null,
  });
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: { ...CANONICAL_SUBTOOLS },
    pendingDrop: null,
  });
  useFrameLockStore.setState({ locks: new Map() });
  useAiModeStore.getState().setAiActive(false);
  useActivePageStore.getState().setActivePageId(requireCanonicalPage(doc).id);
  useViewportStore.getState().cancelAnimation();
  useViewportStore.getState().setViewport(entry.viewport);
  getCurrentLocalScene()?.clearAll();
  clearLocalPresence();
  setInternalClipboard([]);
  clearPendingE2EClipboardPrecondition();
  await e2eResetRegistry.reset();
  doc.undo.clear();
}

function cancelTransientState(): void {
  useTextEditMode.getState().unmount();
  useEditingStore.getState().exitEditingSilently();
  cancelCurrentLiveEditSession();
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitForAccessibilityProjection(doc: WorkspaceDoc): Promise<void> {
  const graph = requireCanonicalPage(doc).sceneGraph;
  const expectedNames = new Set(
    [...graph.getAllNodes().values()].map((node) => node.name),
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
  throw new Error('Canvas accessibility projection did not reach fixture baseline');
}

function validateBaseline(
  doc: WorkspaceDoc,
  entry: E2EFixtureEntry,
  expectedFingerprint: string | null,
): void {
  const page = requireCanonicalPage(doc);
  if (useActivePageStore.getState().activePageId !== page.id) {
    throw new Error('E2E reset left a non-canonical active page');
  }
  if (
    expectedFingerprint === null ||
    sceneFingerprint(page.sceneGraph) !== expectedFingerprint
  ) {
    throw new Error(`E2E fixture "${entry.id}" differs from its rebuilt scene`);
  }
  if (!getCurrentLocalScene()?.isEmpty()) {
    throw new Error('E2E reset left LocalScene overlay state');
  }
  const selection = useSelectionStore.getState();
  if (
    selection.selectedIds.size !== 0 ||
    selection.hoveredId !== null ||
    selection.dropTargetFrameId !== null ||
    selection.editingPathId !== null
  ) {
    throw new Error('E2E reset left selection or pointer state');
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
    editing.lastEntrySource !== null
  ) {
    throw new Error('E2E reset left text editing state');
  }
  const viewport = useViewportStore.getState();
  if (
    viewport.x !== entry.viewport.x ||
    viewport.y !== entry.viewport.y ||
    viewport.scale !== entry.viewport.scale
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
  if (globalThis.sessionStorage && globalThis.sessionStorage.length !== 0) {
    throw new Error('E2E reset left session storage entries');
  }
  if (doc.undo.canUndo() || doc.undo.canRedo()) {
    throw new Error('E2E reset left undo or redo history');
  }
  if (useRendererStatusStore.getState().status.kind !== 'ready') {
    throw new Error('E2E reset completed while the renderer was not ready');
  }
}

let activeEngine: ReturnType<typeof getCurrentCanvasEngine> = null;
let expectedSceneFingerprint: string | null = null;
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
  async rebuildFixture(fixtureId) {
    expectedSceneFingerprint = null;
    expectedSceneFingerprint = await rebuildFixture(
      requireDoc(),
      FIXTURE_CATALOG[fixtureId],
    );
  },
  resetTransient: (fixtureId) =>
    resetTransientState(requireDoc(), FIXTURE_CATALOG[fixtureId]),
  clearSessionStorage() {
    clearSessionStorage();
    resetEditorStorageBaseline();
  },
  async settleRenderer() {
    if (!activeEngine) throw new Error('E2E reset engine was not frozen');
    return activeEngine.settleApplied();
  },
  waitForAccessibility: () => waitForAccessibilityProjection(requireDoc()),
  validate(fixtureId: E2EFixtureId) {
    validateBaseline(
      requireDoc(),
      FIXTURE_CATALOG[fixtureId],
      expectedSceneFingerprint,
    );
  },
  endReset() {
    activeEngine?.endReset();
    activeEngine = null;
  },
};

export const resetCoordinator = new E2EResetCoordinator(dependencies);
