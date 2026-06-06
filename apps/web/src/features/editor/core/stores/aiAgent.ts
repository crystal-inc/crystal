import { create } from 'zustand';
import type { InstallHandle, AgentEvent, LanguageModel } from '@repo/ai';
import { runRenderAgent } from '@repo/ai/agent/render-agent';
import { createNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { fitBoundsToViewport } from '@repo/engine/geometry';
import type { RGBA } from '@repo/paint';
import {
  createRenderAgentSceneAccess,
  renderAgentCommit,
} from '@/features/editor/core/engine/renderAgentSceneAccess';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

type RunAgentFn = InstallHandle['runAgent'];

/** Width/height of the placeholder AI screen frame (a standard phone screen). */
const AI_SCREEN_WIDTH = 390;
const AI_SCREEN_HEIGHT = 844;
/** World gap between existing content and the placeholder frame. */
const AI_SCREEN_GAP = 100;
/**
 * Plain WHITE so the placeholder reads as a blank screen card — and, crucially,
 * theme-neutral: the agent's context extractor excludes this frame, and the
 * target-frame directive tells the model the fill is a temporary placeholder it
 * should overwrite with the design's own background. A dark fill here previously
 * poisoned the derived theme (largest-area background vote) into dark mode.
 */
const AI_SCREEN_FILL_COLOR: RGBA = { r: 1, g: 1, b: 1, a: 1 };

/** Minimal AABB used by the placement helper. */
export interface RootBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Compute the top-left world position for the placeholder AI screen frame so it
 * sits BESIDE existing top-level content: just right of the right-most root's
 * edge (+ gap), vertically aligned with the top-most root. With no roots, the
 * canvas is empty → place at the world origin.
 *
 * Pure (host-agnostic) so it's unit-testable without the engine/doc.
 */
export function placeBesideRoots(rootBounds: readonly RootBounds[]): { x: number; y: number } {
  if (rootBounds.length === 0) return { x: 0, y: 0 };
  let maxRight = -Infinity;
  let minTop = Infinity;
  for (const b of rootBounds) {
    maxRight = Math.max(maxRight, b.x + b.width);
    minTop = Math.min(minTop, b.y);
  }
  return { x: maxRight + AI_SCREEN_GAP, y: minTop };
}

/**
 * The slice of `SceneGraph` the placement helper reads. Kept minimal so the
 * helper is unit-testable with a hand-rolled stub (no engine/doc needed).
 */
export interface PlacementGraphReader {
  getNode(id: string): BaseNode | undefined;
  getAncestors(id: string): BaseNode[];
  getRootIds(): readonly string[];
}

/**
 * Resolve the top-level (root-most) ancestor of `id` — the frame the user is
 * really referencing when they select something nested. Returns the node itself
 * when it's already a root or missing from the graph.
 */
function resolveTopLevelNode(
  graph: PlacementGraphReader,
  id: string,
): BaseNode | undefined {
  const node = graph.getNode(id);
  if (!node) return undefined;
  const ancestors = graph.getAncestors(id);
  // getAncestors walks parent→…→root; the last entry is the root-most ancestor.
  return ancestors.length > 0 ? ancestors[ancestors.length - 1] : node;
}

/**
 * Compute the placeholder's top-left world position, PREFERRING the user's
 * selection: place the new screen just right of the FIRST selected node's
 * top-level frame ancestor (`refRight + gap`, aligned to `refTop`) so it lands
 * next to what the user is referencing. Falls back to {@link placeBesideRoots}
 * when there's no selection (or the selected node can't be resolved).
 *
 * Reads through {@link PlacementGraphReader} so it's pure + unit-testable.
 */
export function placeBesidePreferringSelection(
  graph: PlacementGraphReader,
  selectedIds: readonly string[],
): { x: number; y: number } {
  const ref = selectedIds.length > 0 ? resolveTopLevelNode(graph, selectedIds[0]) : undefined;
  if (ref) {
    const { x, y, width } = ref.components.transform;
    return { x: x + width + AI_SCREEN_GAP, y };
  }
  // No selection (or unresolvable) → sit beside existing top-level content.
  const rootBounds: RootBounds[] = [];
  for (const id of graph.getRootIds()) {
    const node = graph.getNode(id);
    if (node) rootBounds.push(node.components.transform);
  }
  return placeBesideRoots(rootBounds);
}

/**
 * Snapshot the user's live canvas selection as a plain id array, read straight
 * from the selection store (not React). The render-agent uses these ids to scope
 * its design-context style reference — the selected screens become the style
 * source the new generation should match. An empty selection yields `[]`, which
 * the context engine treats as "no style ref" (generate from scratch).
 */
export function currentSelectionIds(): string[] {
  return [...useSelectionStore.getState().selectedIds];
}

/**
 * Lightweight generation tracer. On in dev automatically; toggle in any build
 * from the browser console with `localStorage['ai:debug'] = '1'` (then reload).
 * Logs the whole `start(...)` lifecycle so "nothing happens" always has a reason
 * in the console (most often: no provider model configured → silent bail).
 */
const AI_DEBUG = (() => {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem('ai:debug') === '1') return true;
    return Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
  } catch {
    return false;
  }
})();
const aiLog = (...args: unknown[]): void => {
  if (AI_DEBUG) console.info('[ai]', ...args);
};

export type AgentStatus = 'idle' | 'running' | 'done' | 'error';

/**
 * Create an empty placeholder screen frame (390×844) on the active page root,
 * positioned beside existing top-level content, committed so it's visible
 * INSTANTLY — before the model's read-only preamble would otherwise leave the
 * canvas blank. Returns the new frame id, or `null` if anything goes wrong
 * (no graph/doc, throw) so generation proceeds without a target frame rather
 * than being blocked.
 */
async function createPlaceholderFrame(): Promise<string | null> {
  try {
    const graph = useSceneStore.getState().graph;
    const doc = getCurrentDoc();
    if (!graph || !doc) return null;

    // Place beside the user's selected reference (its right edge), falling back
    // to "beside existing top-level content" when nothing is selected.
    const { x, y } = placeBesidePreferringSelection(graph, currentSelectionIds());

    const frame = createNode('frame', {
      transform: { x, y, width: AI_SCREEN_WIDTH, height: AI_SCREEN_HEIGHT },
      // Solid neutral surface so it reads as a SOLID loading card (not a hollow
      // outline) while the model renders into it. Square corners — a plain
      // screen frame, exactly like a user-drawn one. Cleaned up afterwards if
      // the model never renders into it.
      fills: {
        fills: [
          { paint: { type: 'solid', color: { ...AI_SCREEN_FILL_COLOR } }, opacity: 1, visible: true },
        ],
      },
    });
    frame.name = 'AI Screen';

    await doc.atomic('AI: prepare canvas', () => {
      graph.addNode(frame, null);
    });
    aiLog('placeholder frame created', frame.id, { x, y });

    // Pan/zoom the canvas to the placeholder so the user SEES it appear right
    // where the generation will happen. Guarded — focus must never block the run.
    focusViewportOnBounds({ x, y, width: AI_SCREEN_WIDTH, height: AI_SCREEN_HEIGHT });

    return frame.id;
  } catch (err) {
    console.warn('[ai] failed to create placeholder frame — proceeding without one', err);
    return null;
  }
}

/**
 * Smoothly animate the canvas viewport to frame a world-bounds rect (mirrors
 * `workspaceControls.focusBounds`). Best-effort: a missing canvas size or any
 * throw is swallowed so it can never block generation.
 */
function focusViewportOnBounds(bounds: { x: number; y: number; width: number; height: number }): void {
  try {
    const { width, height } = useCanvasViewportSizeStore.getState();
    if (width === 0 || height === 0) return;
    const target = fitBoundsToViewport(bounds, { width, height });
    useViewportStore.getState().animateTo(target);
  } catch (err) {
    aiLog('viewport focus failed (non-fatal)', err);
  }
}

/**
 * Remove the placeholder frame IFF it's still empty after the run (the model
 * ignored it / created its own top-level frame). If it has children, the model
 * rendered into it — keep it. Fully guarded: cleanup must never throw.
 */
async function cleanupPlaceholderFrame(frameId: string): Promise<void> {
  try {
    const graph = useSceneStore.getState().graph;
    const doc = getCurrentDoc();
    if (!graph || !doc) return;
    if (!graph.getNode(frameId)) return; // already gone
    if (graph.getChildIds(frameId).length > 0) return; // model used it — keep
    await doc.atomic('AI: cleanup', () => {
      graph.removeNode(frameId);
    });
    aiLog('removed empty placeholder frame', frameId);
  } catch (err) {
    console.warn('[ai] failed to clean up placeholder frame', err);
  }
}

/** Raw payload of an `inspiration-set` AgentEvent, stashed for the UI layer. */
export interface InspirationSet {
  mainFrameId: string;
}

/**
 * Pure reducer: given the prior live status and the next AgentEvent, return the
 * status the banner should show. An `applying` event with a friendly `label`
 * (emitted by the render-agent per tool call) advances the status; every other
 * event leaves it unchanged. Exported for testing.
 */
export function reduceCurrentStatus(prev: string | null, event: AgentEvent): string | null {
  if (event.type === 'applying' && event.label) return event.label;
  return prev;
}

interface AiAgentState {
  /**
   * AI mode — single source of truth for "the user is talking to the AI".
   * When on, the canvas selection highlight turns pink (see
   * `stateProvider.getTheme`) and the agent reads the live selection as context.
   * Lives here (not in component-local state) so non-React consumers like the
   * renderer's state provider can read it.
   */
  aiMode: boolean;
  /**
   * The legacy plan/catalog `runAgent` from the installed AI handle; null when
   * AI isn't available. Retained as a fallback ONLY — the product "generate"
   * flow now drives the ported render-agent (`runRenderAgent`) whenever a
   * provider language model is present (see `renderAgentModel` + `start`).
   */
  runAgentFn: RunAgentFn | null;
  /**
   * The AI-SDK `LanguageModel` from the installed AI handle
   * (`handle.getLanguageModel()`), or null when no provider key was supplied.
   * Present → `start` drives the tool-calling render-agent; absent → fall back
   * to `runAgentFn` (or surface "AI unavailable" when that's null too).
   */
  renderAgentModel: LanguageModel | null;
  status: AgentStatus;
  /**
   * True while a saved sample is being replayed. Replay isn't an agent run, but
   * it should surface the SAME generation indicator, so the top-bar gate reads
   * `status === 'running' || replaying` (via `useAiAgent().generating`).
   */
  replaying: boolean;
  events: AgentEvent[];
  /**
   * Friendly live status of what the agent is doing RIGHT NOW (e.g. "Building
   * Header…", "Adjusting layout…"). Driven by the render-agent's per-tool-call
   * `applying` event labels. `null` before the first labelled event and whenever
   * idle. The generation banner narrates this so the multi-minute run never
   * looks frozen.
   */
  currentStatus: string | null;
  prompt: string;
  controller: AbortController | null;
  /**
   * The most recent `inspiration-set` event payload. The drain site stashes the
   * raw set here; the UI layer's `useInspirationRun` opens the session with the
   * main frame id, then marks it consumed. `null` once consumed (or never
   * emitted).
   */
  lastInspirationSet: InspirationSet | null;

  setAiMode: (on: boolean) => void;
  toggleAiMode: () => void;
  /** Toggle the replay-in-progress flag (drives the generation indicator). */
  setReplaying: (on: boolean) => void;
  setRunAgent: (fn: RunAgentFn | null) => void;
  /** Capture the AI-SDK model from the install handle (null clears it). */
  setRenderAgentModel: (model: LanguageModel | null) => void;
  start: (prompt: string) => Promise<void>;
  stop: () => void;
  clear: () => void;
  /** Mark the stashed inspiration set consumed so it opens the session once. */
  consumeInspirationSet: () => void;
  /** Pure status reducer, exposed on the store for focused testing. */
  reduceCurrentStatus: (prev: string | null, event: AgentEvent) => string | null;
}

/**
 * Session-local agent run state. The AI install handle's `runAgent` is captured
 * at workspace bootstrap; `start` consumes the AgentEvent stream into `events`
 * so both the chat input and the response panel render off one source.
 */
export const useAiAgentStore = create<AiAgentState>((set, get) => ({
  aiMode: false,
  runAgentFn: null,
  renderAgentModel: null,
  status: 'idle',
  replaying: false,
  events: [],
  currentStatus: null,
  prompt: '',
  controller: null,
  lastInspirationSet: null,

  reduceCurrentStatus,

  setAiMode: (on) => set({ aiMode: on }),
  toggleAiMode: () => set((s) => ({ aiMode: !s.aiMode })),

  setReplaying: (on) => set({ replaying: on }),

  setRunAgent: (fn) => set({ runAgentFn: fn }),

  setRenderAgentModel: (model) => set({ renderAgentModel: model }),

  start: async (prompt) => {
    const { runAgentFn, renderAgentModel, status } = get();
    aiLog('start() called', {
      promptLen: prompt.trim().length,
      status,
      hasModel: !!renderAgentModel,
      hasLegacyRunAgent: !!runAgentFn,
    });
    if (status === 'running') {
      aiLog('skip: a generation is already running');
      return;
    }
    if (prompt.trim().length === 0) {
      aiLog('skip: empty prompt');
      return;
    }
    // Prefer the ported tool-calling render-agent whenever a provider model is
    // available. The legacy plan/catalog `runAgentFn` stays as the fallback for
    // the (dev-only, keyless) path where no model was installed — and we bail
    // entirely if neither is available.
    if (!renderAgentModel && !runAgentFn) {
      // The #1 cause of "nothing happens": no provider model. installAi only
      // wires google/vertex/moonshot today (anthropic/openai keys are ignored),
      // so without VITE_GOOGLE_API_KEY (or vertex/moonshot) renderAgentModel is
      // null and there's no legacy fallback either. Make it LOUD, not silent.
      console.warn(
        '[ai] generation skipped — no AI model configured. Set VITE_GOOGLE_API_KEY ' +
          '(or vertex/moonshot) in apps/web/.env and restart the dev server. ' +
          '(anthropic/openai keys are not wired in installAi yet.) ' +
          'Or use the ⌘J chat, which takes a BYO key in its settings.',
      );
      return;
    }

    const path = renderAgentModel ? 'render-agent' : 'legacy runAgent';
    aiLog(`generating via ${path}: "${prompt.slice(0, 80)}${prompt.length > 80 ? '…' : ''}"`);
    const controller = new AbortController();
    set({
      status: 'running',
      events: [],
      currentStatus: null,
      prompt,
      controller,
      lastInspirationSet: null,
    });

    // Render-agent path only: pre-create an empty placeholder screen frame so
    // the canvas shows something IMMEDIATELY (the model otherwise does ~13
    // read-only tool calls before its first render → blank canvas feels stuck).
    // The agent is told to render INTO it (parent_id); if it ignores it we
    // remove the empty frame after the run. Never blocks generation: a failure
    // yields `null` and the run proceeds with no target frame.
    const targetFrameId = renderAgentModel ? await createPlaceholderFrame() : null;

    // Both paths yield the SAME `AgentEvent` stream, so the generation
    // indicator + inspiration-set drain below are pipeline-agnostic.
    const stream: AsyncIterable<AgentEvent> = renderAgentModel
      ? runRenderAgent({
          model: renderAgentModel,
          sceneAccess: createRenderAgentSceneAccess(),
          commit: renderAgentCommit,
          prompt,
          // The live canvas selection scopes the design-context style reference:
          // whatever screens the user has selected become the style source the
          // new generation should match (empty → no style ref).
          selectionIds: currentSelectionIds(),
          // The placeholder frame the model should build inside (undefined if
          // creation failed → falls back to the model's own top-level frame).
          targetFrameId: targetFrameId ?? undefined,
          signal: controller.signal,
        })
      : runAgentFn!({ prompt, signal: controller.signal });

    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    let eventCount = 0;
    try {
      for await (const event of stream) {
        eventCount += 1;
        if (event.type === 'error') console.error('[ai] event error:', event.message);
        else aiLog('event', event.type, event);
        set((s) => ({
          events: [...s.events, event],
          currentStatus: reduceCurrentStatus(s.currentStatus, event),
          lastInspirationSet:
            event.type === 'inspiration-set'
              ? { mainFrameId: event.mainFrameId }
              : s.lastInspirationSet,
        }));
      }
      const errored = get().events.some((e) => e.type === 'error');
      aiLog(
        `done (${errored ? 'with errors' : 'ok'}) — ${eventCount} events in ` +
          `${t0 ? Math.round(performance.now() - t0) : '?'}ms`,
      );
      if (eventCount <= 1) {
        console.warn(
          '[ai] the agent emitted (almost) no events — the model likely returned ' +
            'nothing or errored before streaming. Check the [ai:agent] logs above ' +
            'and the Network tab for the provider request.',
        );
      }
      set({ status: errored ? 'error' : 'done', currentStatus: null, controller: null });
    } catch (err) {
      console.error('[ai] generation threw:', err);
      set((s) => ({
        status: 'error',
        currentStatus: null,
        events: [...s.events, { type: 'error', message: err instanceof Error ? err.message : String(err) }],
        controller: null,
      }));
    } finally {
      // Remove the placeholder frame if the model never rendered into it
      // (success OR error). No-op when it has children (the model used it) or
      // when no frame was created. Guarded internally — never throws.
      if (targetFrameId) await cleanupPlaceholderFrame(targetFrameId);
    }
  },

  stop: () => {
    get().controller?.abort();
    set({ currentStatus: null, controller: null });
  },

  clear: () =>
    set({ status: 'idle', events: [], currentStatus: null, prompt: '', lastInspirationSet: null }),

  consumeInspirationSet: () => set({ lastInspirationSet: null }),
}));
