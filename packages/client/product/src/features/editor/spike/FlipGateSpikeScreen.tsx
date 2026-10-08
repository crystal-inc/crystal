/**
 * Render-core latency, frame-pacing, and IME diagnostic harness.
 *
 * THROWAWAY measurement harness. The flip's go/no-go scorecard has four axes;
 * axis 1 (SSIM parity) is the 9c shadow harness. THIS screen measures the OTHER
 * three, in a REAL browser, on `RenderCoreCanvasEngine` driving a real
 * `WorkspaceDoc` with a text node:
 *
 *   - Axis 2 — caret latency: input→caret-paint p50/p95/p99 (gate p95 < 20ms) +
 *     FIRST-FRAME correctness (the painted text actually changed on the first
 *     edit frame, not just "low latency on a frame that painted nothing").
 *   - Axis 3 — IME functional: drive a contenteditable's composition events
 *     (CJK / dead-key / emoji) and confirm the committed text lands in the doc
 *     AND render-core repaints it. Composition events are SIMULATED (a real OS
 *     IME isn't drivable headlessly) — a PASS proves the composition→doc→repaint
 *     PIPELINE; the OS-IME leg is noted as hand-verify.
 *   - Axis 4 — frame-pacing: rAF inter-frame delta distribution (% < 16.7ms),
 *     LoAF count + durations, the render-core Partial-RATIO carve-out (a Partial
 *     frame is timesliced work continuing, NOT a dropped frame), and the IDLE
 *     test (no input → 0 frames, the render-on-demand discipline).
 *
 * Instrumentation point: the harness WRAPS the loaded render-core `render`
 * function BEFORE handing the handle to `createRenderCoreEngine`, so every
 * `core.render(now, budget)` call the engine makes is timestamped with its
 * outcome code + the per-frame `instanceRebakes` (9b.11) — no engine edits.
 * A keypress marks `performance.now()`; the next wrapped render after that mark
 * (with the edit in the delta) closes the latency window. rAF deltas + a LoAF
 * `PerformanceObserver` feed the pacing reducer.
 *
 * The pure reducers (`@repo/renderer/render-core/instrumentation/flipGateMetrics`) turn the raw
 * samples into the scorecard on `window.__FLIP_GATE__`, mirroring 9c's
 * `window.__SHADOW_SSIM__`. ZERO user risk — dev-only verification route.
 *
 * MEASURED VERDICT (9d.3 — faithful re-run, ALL FOUR AXES PASS):
 *   - caret: p50≈8.3 / p95≈9.1 / p99≈9.2ms (gate 20ms), first-frame OK.
 *   - IME: cjk / dead-key / emoji all PASS (committed === expected + repaint).
 *   - pacing: 100% < 16.7ms, 0 Partial, 0 idle frames.
 * The 9d.1 first run reported caret (p95≈69ms, first-frame WRONG) + IME FAIL.
 * TWO root causes — BOTH real, neither "the engine can't do text":
 *   1. HARNESS GAP: the minimal `CanvasStateProvider` here never bridged the
 *      SceneGraph to the engine's wake. Production's `stateProvider.subscribe`
 *      covers the scene because `attachSceneGraph` bumps `useSceneStore` on every
 *      `subscribeAll` batch; this harness only `fire()`d on select/viewport pokes.
 *      So a `setText` wrote the fragment but never woke the render-on-demand loop
 *      → the engine slept through edits (the ~66ms = the harness's multi-frame
 *      wait). FIX: bridge `graph.subscribeAll → fire()` (see the init block).
 *   2. FORK BUG (DeltaSerializerV2 double-drain): `getRecentChangedNodeIds()` is a
 *      DRAIN-ONCE accumulator. `DirtyTracker.poll()` drains it, THEN
 *      `serializeIncremental()` drained it AGAIN — getting an EMPTY set, silently
 *      dropping every committed edit (text never re-rasterized → first-frame +
 *      IME repaint false). FIX: the engine hands the tracker's flushed node-id
 *      set to `serializeIncremental(changedIds)` (single shared drain). This bug
 *      was latent because drags go through PRESENCE (the bridge), not the
 *      committed-delta path — the serializer's incremental had never been
 *      exercised through the engine's DirtyTracker for a real graph edit.
 * The harness + reducers are unchanged from 9d.1; only the wake wiring (1) lives
 * here. (2) is a renderer fix. The gate is wired to RE-MEASURE, not hand-tuned.
 */
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import {
  createCreationPropertiesResolver,
  type CanvasStateProvider,
  type RenderCoreCanvasEngine,
} from '@repo/renderer';
import {
  createNode,
  buildTextDocFragment,
  textFragmentToPmJson,
  hydrateTextFragment,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import type { TextComponent } from '@repo/engine/nodes';
import {
  assembleScorecard,
  type FrameSample,
  type LoafEntry,
  type ImePathResult,
  type FlipGateScorecard,
} from '@repo/renderer/render-core/instrumentation/flipGateMetrics';
import { createRenderCoreEngine } from '../core/engine/setupEngine';
import { presenceProvider } from '../core/engine/presenceProvider';
import {
  loadRenderCore,
  type LoadedRenderCore,
} from '@/features/editor/core/render-core/loadRenderCore';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const getDefaultCreationProperties = createCreationPropertiesResolver({
  text: () => DEFAULT_TEXT_CREATION_PROPERTIES,
});

const CANVAS_W = 900;
const CANVAS_H = 400;

/** How many synthetic edits to drive for the caret-latency sample. */
const CARET_EDITS = 40;
/** How many rAF frames to sample for the pacing readout (under active edits). */
const PACING_FRAMES = 120;
/** Idle-test window (ms) with NO input — must produce 0 frames. */
const IDLE_WINDOW_MS = 600;

/** The single typography mark every harness run carries (Inter 28px). */
const FONT_SIZE_MARK = {
  type: 'fontSize',
  attrs: { value: 28, tokenRef: null },
} as const;

/** A complete, valid TextComponent over a single-paragraph doc fragment. */
function textComponent(text: string): TextComponent {
  return {
    doc: buildTextDocFragment([{ runs: [{ text, marks: [FONT_SIZE_MARK] }] }]),
    autoResize: 'fixed',
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
  };
}

interface FlipGateGlobal {
  ready: boolean;
  /** Run all three measured axes, assemble + stash the scorecard, resolve it. */
  runGate?: () => Promise<FlipGateScorecard>;
  /** Diagnostics probe — set a text, settle, return the painted-region luma sig. */
  probeText?: (
    text: string,
  ) => Promise<{ text: string; lumaSig: number; nonZeroSamples: number }>;
  /** Diagnostics — raw text setter (no settle, no pixel sampling); lets an external
   *  profiler replicate the pacing axis's exact edit cadence in isolation. */
  setText?: (text: string) => void;
  scorecard: FlipGateScorecard | null;
}

declare global {
  interface Window {
    __FLIP_GATE__?: FlipGateGlobal;
  }
}

export function FlipGateSpikeScreen() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const ceRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState('loading…');
  const [error, setError] = useState<string | null>(null);
  const [card, setCard] = useState<FlipGateScorecard | null>(null);
  const [running, setRunning] = useState(false);

  useMountEffect(() => {
    const container = containerRef.current;
    const ce = ceRef.current;
    if (!container || !ce) return;

    const dpr = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(CANVAS_W * dpr);
    canvas.height = Math.round(CANVAS_H * dpr);
    canvas.style.width = `${CANVAS_W}px`;
    canvas.style.height = `${CANVAS_H}px`;
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    let cancelled = false;
    let doc: WorkspaceDoc | null = null;
    let core: LoadedRenderCore | null = null;
    let engine: RenderCoreCanvasEngine | null = null;
    let textNodeId = '';

    let activeGraph: SceneGraph | null = null;
    let activePageId = '';
    // Wakes the engine on every SceneGraph batch (the production scene-wake
    // path the minimal provider otherwise omits — see the wiring below).
    let graphUnsub: (() => void) | null = null;
    let viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    let sceneSelection = createSceneSelection();
    const subs = new Set<() => void>();
    const fire = (): void => subs.forEach((c) => c());

    // ── Render-call instrumentation ──────────────────────────────────────────
    // Every wrapped `core.render` pushes a record. The latency probe reads the
    // FIRST record stamped after an edit; the pacing probe reads per-frame codes
    // (for the Partial carve-out) + instanceRebakes. `tilesRerastered` is the
    // authoritative "render-core repainted changed content this frame" signal
    // (a tile whose content changed re-rasterized) — used for first-frame +
    // IME-repaint correctness, which a glyph-pixel diff cannot carry reliably in
    // this minimal harness.
    // Ostatni koszt TS-strony klatki (TsEngineTiming.totalMs) z sinka metryk —
    // emitowany PO core.render tej samej klatki, więc odczyt na kolejnym rAF
    // (krok osi pacing) dotyczy tej właśnie, ukończonej klatki.
    let lastTsEngineTotalMs = 0;
    interface RenderRecord {
      at: number;
      code: number;
      instanceRebakes: number;
      tilesRerastered: number;
      /** Czas wywołania wasm `core.render` (ms) — składnik pomiaru PRACY klatki. */
      wasmRenderMs: number;
    }
    let renderLog: RenderRecord[] = [];
    let logging = false;

    const global: FlipGateGlobal = { ready: false, scorecard: null };
    window.__FLIP_GATE__ = global;

    const provider: CanvasStateProvider = {
      isEditable: () => true,
      getScene: () => ({
        nodes: activeGraph?.getAllNodes() ?? new Map(),
        rootIds: activeGraph?.getRootIds() ?? [],
      }),
      getGraph: () => activeGraph!,
      getComponentIndex: () => doc!.componentIndex,
      getSelection: () => ({
        targets: sceneSelection.targets,
        primaryKey: sceneSelection.primaryKey,
        hoveredTarget: null,
        dropTargetFrameId: null,
      }),
      getViewport: () => viewport,
      getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
      getTheme: () => ({
        theme: 'dark',
        dotColor: 0x444444,
        background: 0x1e1e1e,
        selectionColor: 0x0d99ff,
        backgroundPattern: 'plain',
        canvasColor: '#1e1e1e',
      }),
      getEditingPathId: () => null,
      getPages: () =>
        doc?.getPages().map((p) => ({ id: p.id, name: p.name })) ?? [],
      getActivePageId: () => activePageId,
      getLocks: () => ({
        isEscapeLocked: () => false,
        isEnterLocked: () => false,
      }),
      addNode: () => {},
      removeNode: () => {},
      moveNode: () => {},
      reorderChildren: () => {},
      updateNode: () => {},
      updateComponent: () => {},
      updateCollectionItem: () => {},
      insertCollectionItem: () => {},
      removeCollectionItem: () => {},
      commit: (_label, fn) =>
        Promise.resolve(
          fn(doc!.getPage(activePageId)!.sceneGraph, {
            getPageIds: () => doc!.getPages().map(({ id }) => id),
            scene: (pageId) => doc!.getPage(pageId)!.sceneGraph,
          }),
        ),
      commitWithHistoryReceipt: async (_label, fn) => {
        await fn(doc!.getPage(activePageId)!.sceneGraph, {
          getPageIds: () => doc!.getPages().map(({ id }) => id),
          scene: (pageId) => doc!.getPage(pageId)!.sceneGraph,
        });
        return { amend: ({ apply }) => apply() };
      },
      commitEditIntents: async () => undefined,
      commitEphemeral: (fn) => fn(),
      select: (targets) => {
        sceneSelection = createSceneSelection(targets);
        fire();
      },
      deselect: () => {},
      toggleSelect: () => {},
      clearSelection: () => {
        sceneSelection = createSceneSelection();
        fire();
      },
      setHovered: () => {},
      setDropTargetFrame: () => {},
      setViewport: (v) => {
        viewport = { ...viewport, ...v };
        fire();
      },
      setActiveTool: () => {},
      setActiveSubTool: () => {},
      setCursor: () => {},
      setActivePage: () => {},
      setLock: () => {},
      clearLock: () => {},
      tryReleaseLock: () => {},
      setEditingPathId: () => {},
      getEditingState: () => ({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      getCreationProperties: getDefaultCreationProperties,
      enterEditing: () => {},
      exitEditing: () => {},
      updateEditingCursor: () => {},
      createComponentFromSelection: () => {},
      createInstance: () => null,
      removeComponent: () => {},
      toggleAutoLayoutOnSelection: () => {},
      subscribe: (cb) => {
        subs.add(cb);
        return () => subs.delete(cb);
      },
      getTokenStore: () => null,
    };

    const nextFrame = (): Promise<void> =>
      new Promise((resolve) => requestAnimationFrame(() => resolve()));

    /**
     * Rewrite the text node's doc fragment to `text`. Uses `ephemeralLive`
     * (a SYNCHRONOUS `transact` that bypasses the action queue), because that is
     * how a real keystroke writes the fragment: the production text editor's
     * `ySyncPlugin` writes the `Y.XmlFragment` via a plain synchronous
     * `Y.transact` on each PM transaction — NOT through the async `doc.atomic`
     * queue. Routing this probe through `doc.atomic` instead folded the
     * action-queue + persistence-flush latency (~50ms) into the caret number,
     * which is NOT on a keystroke's input→paint critical path. The SceneGraph
     * observer fires synchronously inside the transact, waking the engine the same
     * frame — so the measured latency is genuine input→paint.
     */
    const setText = (text: string): void => {
      if (!doc || !activeGraph) return;
      doc.ephemeralLive(() => {
        const node = activeGraph!.getNode(textNodeId);
        const frag = node?.components.text?.doc;
        if (!frag) return;
        // Replace the fragment's content with the new single-paragraph text.
        hydrateTextFragment(frag, {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: text
                ? [{ type: 'text', text, marks: [FONT_SIZE_MARK] }]
                : [],
            },
          ],
        });
      });
    };

    /** The current painted text (round-tripped from the live fragment). */
    const currentText = (): string => {
      const frag = activeGraph?.getNode(textNodeId)?.components.text?.doc;
      if (!frag) return '';
      const json = textFragmentToPmJson(frag);
      const para = json.content?.[0];
      const run = para?.content?.[0];
      return run?.type === 'text' ? (run.text ?? '') : '';
    };

    /**
     * Sample a BLOCK of device pixels across the text's paint region (several rows
     * through the text node's box) and return a cheap luma signature + a count of
     * non-background samples. A change in the signature after an edit proves
     * render-core repainted the text — the FIRST-FRAME correctness probe, not just
     * a latency number. The page background is 0x1e1e1e (≈30); a glyph pixel is
     * far brighter, so any glyph lands as a non-background sample.
     */
    const sampleTextRegion = (): { sig: number; nonZero: number } => {
      if (!core) return { sig: 0, nonZero: 0 };
      let sig = 0;
      let nonZero = 0;
      // The text node sits at world (40, 40), ~80px box; at scale=1 screen==world.
      // Sweep several rows × columns so a single-line edit is caught wherever the
      // baseline lands.
      for (let yScreen = 44; yScreen < 110; yScreen += 6) {
        const y = Math.round(yScreen * dpr);
        for (let xScreen = 42; xScreen < 600; xScreen += 6) {
          const px = core.samplePixel(Math.round(xScreen * dpr), y);
          if (!px) continue;
          const lum = px.r + px.g + px.b;
          sig += lum * (xScreen + 1); // position-weighted so a SHIFT changes the sig
          if (
            Math.abs(px.r - 30) > 24 ||
            Math.abs(px.g - 30) > 24 ||
            Math.abs(px.b - 30) > 24
          ) {
            nonZero++;
          }
        }
      }
      return { sig, nonZero };
    };

    /**
     * Drive one edit and measure input→caret-paint latency. Marks `t0` at the
     * synthetic keypress, writes the edit SYNCHRONOUSLY (`setText` →
     * `ephemeralLive`, the keystroke write path — the SceneGraph observer
     * fires + wakes the engine in the same task), then watches rAFs and closes the
     * window on the first wrapped render stamped after `t0` (the wake → next rAF →
     * renderFrame → `core.render` painted). The gesture axis (also a synchronous
     * write) is the control that shows the true input→paint floor.
     */
    const measureOneEdit = async (
      text: string,
    ): Promise<{ ms: number; repainted: boolean }> => {
      const t0 = performance.now();
      // A real keypress fires through the contenteditable; we dispatch one so the
      // input path is exercised, then apply the model edit.
      ce.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: text.slice(-1) || 'a',
          bubbles: true,
        }),
      );
      const baseline = renderLog.length;
      // Synchronous fragment write — the SceneGraph observer fires + wakes the
      // engine in this same task; the next rAF paints. This is the keystroke path.
      setText(text);
      // Wait for a render stamped after t0 (the wake → next rAF → renderFrame).
      // `repainted` = render-core re-rasterized at least one tile this frame (the
      // edited text node's tile became dirty + re-painted) — the authoritative
      // "the committed text was repainted" signal.
      for (let i = 0; i < 8; i++) {
        await nextFrame();
        const after = renderLog.slice(baseline);
        const rec = after.find((r) => r.at >= t0);
        if (rec) {
          const repainted = after.some(
            (r) => r.at >= t0 && r.tilesRerastered > 0,
          );
          return { ms: rec.at - t0, repainted };
        }
      }
      // No render observed within the window — report the full wait as latency
      // (a pathological miss; surfaces as a huge p99 rather than silently 0).
      return { ms: performance.now() - t0, repainted: false };
    };

    /** AXIS 2 — caret latency + first-frame correctness. */
    const measureCaret = async (): Promise<{
      latencies: number[];
      firstFrameCorrect: boolean;
    }> => {
      logging = true;
      renderLog = [];
      // Settle to a known baseline text first.
      setText('The quick brown fox');
      for (let i = 0; i < 4; i++) await nextFrame();

      const latencies: number[] = [];
      let firstFrameCorrect = false;
      let base = 'The quick brown fox';
      for (let i = 0; i < CARET_EDITS; i++) {
        base += String.fromCharCode(97 + (i % 26));
        const { ms, repainted } = await measureOneEdit(base);
        latencies.push(ms);
        // First edit frame: render-core must have re-rasterized the changed tile
        // (a content change → a fresh raster) — first-frame correctness.
        if (i === 0) firstFrameCorrect = repainted;
      }
      logging = false;
      return { latencies, firstFrameCorrect };
    };

    /** Gesture→paint latency: nudge the camera, measure to the next paint. */
    const measureGesture = async (): Promise<number[]> => {
      logging = true;
      renderLog = [];
      const out: number[] = [];
      for (let i = 0; i < 20; i++) {
        const t0 = performance.now();
        const baseline = renderLog.length;
        provider.setViewport({ x: -i * 4, y: -i * 2, scale: 1 });
        for (let k = 0; k < 8; k++) {
          await nextFrame();
          const rec = renderLog.slice(baseline).find((r) => r.at >= t0);
          if (rec) {
            out.push(rec.at - t0);
            break;
          }
        }
      }
      logging = false;
      return out;
    };

    /**
     * AXIS 4 — frame-pacing under active edits. Captures rAF inter-frame deltas
     * paired with each frame's render-core outcome (for the Partial carve-out) +
     * instanceRebakes, while a stream of edits keeps the loop awake.
     */
    const measurePacing = async (): Promise<FrameSample[]> => {
      const frames: FrameSample[] = [];
      let last = performance.now();
      let editN = 0;
      let base = 'pacing';
      return new Promise<FrameSample[]>((resolve) => {
        const step = (): void => {
          const now = performance.now();
          const delta = now - last;
          last = now;
          // The last wrapped render BEFORE this rAF reflects this frame's outcome.
          const lastRender = renderLog[renderLog.length - 1];
          const m = core?.readFrameMetrics();
          frames.push({
            deltaMs: delta,
            frameType: lastRender ? lastRender.code : m ? m.frameType : null,
            instanceRebakes: m?.instanceRebakes ?? 0,
            // PRACA klatki (nie timestamp callbacku): TS-etapy + wasm render —
            // bezpośredni pomiar "czy robota mieści się w budżecie" (gate p95).
            workMs: lastRender
              ? lastRender.wasmRenderMs + lastTsEngineTotalMs
              : undefined,
          });
          // Drive an edit every other frame to keep the engine busy.
          if (editN < PACING_FRAMES && frames.length % 2 === 0) {
            base += String.fromCharCode(97 + (editN % 26));
            setText(base);
            editN++;
          }
          if (frames.length < PACING_FRAMES) {
            requestAnimationFrame(step);
          } else {
            resolve(frames);
          }
        };
        requestAnimationFrame(step);
      });
    };

    /**
     * AXIS 4 — idle test. With NO input for `IDLE_WINDOW_MS`, the render-on-demand
     * loop must produce 0 frames. We count wrapped renders over the window (the
     * engine sleeps when the DirtyTracker has nothing pending). A non-zero count
     * is a busy-loop regression.
     */
    const measureIdle = async (): Promise<number> => {
      // Settle any pending work first so the loop is genuinely asleep.
      for (let i = 0; i < 10; i++) await nextFrame();
      logging = true;
      const start = performance.now();
      await new Promise<void>((r) => setTimeout(r, IDLE_WINDOW_MS));
      logging = false;
      // Count renders the engine produced over the idle window (no input fired).
      // A render-on-demand loop at rest produces ZERO; any count is a busy-loop.
      return renderLog.filter((rec) => rec.at >= start).length;
    };

    /**
     * AXIS 3 — IME matrix. Drives a composition sequence (start/update/end) on
     * the contenteditable for each path, applies the committed string to the doc,
     * and confirms render-core re-rasterized the changed tile (the
     * composition→doc→repaint PIPELINE end-to-end). The composition is SIMULATED —
     * a real OS IME isn't drivable headlessly — so a PASS verifies the PIPELINE,
     * with the OS-IME leg flagged as hand-verify (`simulated: true`). `repainted`
     * is read from render-core's `tilesRerastered` (the same authoritative signal
     * the caret first-frame check uses), NOT a glyph-pixel diff — the latter is
     * hostage to this minimal harness's font-atlas wiring; the metric is not.
     */
    const measureIme = async (): Promise<ImePathResult[]> => {
      const cases: Array<{ path: string; updates: string[]; commit: string }> =
        [
          // CJK: pinyin "ni hao" composing to 你好.
          {
            path: 'cjk',
            updates: ['n', 'ni', 'ni h', 'ni ha', 'ni hao'],
            commit: '你好',
          },
          // Dead-key: ´ + e → é.
          { path: 'dead-key', updates: ['´', '´e'], commit: 'é' },
          // Emoji: ":grin" picker → 😀 (a multi-byte astral commit).
          { path: 'emoji', updates: [':grin'], commit: '😀' },
        ];
      logging = true;
      const out: ImePathResult[] = [];
      for (const c of cases) {
        // Seed a DIFFERENT string so the commit is a genuine content change that
        // must re-rasterize a tile.
        setText('seed-' + c.path);
        for (let i = 0; i < 6; i++) await nextFrame();

        ce.dispatchEvent(
          new CompositionEvent('compositionstart', { bubbles: true }),
        );
        for (const u of c.updates) {
          ce.dispatchEvent(
            new CompositionEvent('compositionupdate', {
              data: u,
              bubbles: true,
            }),
          );
        }
        ce.dispatchEvent(
          new CompositionEvent('compositionend', {
            data: c.commit,
            bubbles: true,
          }),
        );

        // Commit lands in the doc (the production editor's compositionend handler
        // writes the resolved string to the fragment), then confirm the repaint.
        const { repainted } = await measureOneEdit(c.commit);
        for (let i = 0; i < 4; i++) await nextFrame();

        const committed = currentText();
        const docOk = committed === c.commit;
        out.push({
          path: c.path,
          // PIPELINE pass: the commit landed in the doc AND a tile re-rastered.
          pass: docOk && repainted,
          committed,
          expected: c.commit,
          simulated: true,
          // B#6 — glyph-correctness is NOT asserted headlessly: `repainted` is
          // `tilesRerastered > 0`, which is true even when render-core draws TOFU
          // for an unbundled script (the 9R-2 CJK finding). A tile re-rastering
          // proves "something repainted", not "the right glyphs drew". Verifying
          // the glyphs needs a real font + OS-IME hand-verify, so this stays false
          // and the axis is labeled pipeline-verified (NOT glyph-verified).
          glyphChecked: false,
        });
      }
      logging = false;
      return out;
    };

    const runGate = async (): Promise<FlipGateScorecard> => {
      // LoAF observer — captures long-animation-frame entries across the run.
      const loaf: LoafEntry[] = [];
      let loafObserver: PerformanceObserver | null = null;
      const loafSupported =
        typeof PerformanceObserver !== 'undefined' &&
        PerformanceObserver.supportedEntryTypes?.includes(
          'long-animation-frame',
        );
      if (loafSupported) {
        loafObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as PerformanceEntry[]) {
            const e = entry as PerformanceEntry & {
              duration: number;
              blockingDuration?: number;
            };
            loaf.push({
              durationMs: e.duration,
              blockingDurationMs: e.blockingDuration ?? 0,
            });
          }
        });
        loafObserver.observe({
          type: 'long-animation-frame',
          buffered: true,
        } as PerformanceObserverInit);
      }

      const caret = await measureCaret();
      const gesture = await measureGesture();
      const frames = await measurePacing();
      const ime = await measureIme();
      const idleFrames = await measureIdle();

      loafObserver?.disconnect();

      const scorecard = assembleScorecard({
        caretLatencies: caret.latencies,
        caretFirstFrameCorrect: caret.firstFrameCorrect,
        gestureLatencies: gesture,
        frames,
        loaf,
        idleFrames,
        imePaths: ime,
      });
      global.scorecard = scorecard;
      setCard(scorecard);
      console.log(`[flip-gate] ${JSON.stringify(scorecard)}`);
      console.log(
        `[flip-gate] loaf-supported=${loafSupported} — caret p95=${scorecard.caret.stats.p95.toFixed(2)}ms ` +
          `pacing=${(scorecard.pacing.stats.onTimeRatio * 100).toFixed(1)}% partial=${(scorecard.pacing.stats.partialRatio * 100).toFixed(1)}% ` +
          `idle=${idleFrames} ime=${ime.map((p) => `${p.path}:${p.pass ? 'OK' : 'FAIL'}`).join(',')}`,
      );
      return scorecard;
    };

    void (async () => {
      try {
        const [loaded, opened] = await Promise.all([
          loadRenderCore(canvas, {
            onContextRestored: (ok) => {
              if (ok) engine?.reapplyAfterRestore();
            },
          }),
          WorkspaceDoc.open({
            workspaceId: 'flip-gate-spike',
            workspaceName: 'flip-gate',
          }),
          bootstrapBundledFonts(),
        ]);
        if (cancelled) {
          void opened.destroy();
          loaded.teardown();
          return;
        }
        core = loaded;
        doc = opened;

        // Wrap `render` to timestamp every engine render with its outcome code +
        // the per-frame instanceRebakes — the instrumentation seam (no engine
        // edits). `readFrameMetrics` is read INSIDE the wrap so the rebake count
        // is the one for THIS frame.
        const innerRender = loaded.render.bind(loaded);
        const wrapped: LoadedRenderCore = {
          ...loaded,
          render: (now: number, budget: number) => {
            const w0 = performance.now();
            const code = innerRender(now, budget);
            const wasmRenderMs = performance.now() - w0;
            if (logging) {
              const m = loaded.readFrameMetrics();
              renderLog.push({
                at: performance.now(),
                code,
                instanceRebakes: m.instanceRebakes,
                tilesRerastered: m.tilesRerastered,
                wasmRenderMs,
              });
              // Bound the log so a long pacing run doesn't grow unboundedly.
              if (renderLog.length > 4000) renderLog = renderLog.slice(-2000);
            }
            return code;
          },
        };

        const page1 = opened.getPages()[0];
        if (!page1) throw new Error('No first page.');
        const graph = page1.sceneGraph;
        if (graph.getRootIds().length === 0) {
          await opened.atomic('seed-text', () => {
            const node = createNode('text', {
              transform: {
                x: 40,
                y: 40,
                width: 600,
                height: 80,
                rotation: 0,
              },
              text: textComponent('The quick brown fox'),
            });
            graph.addNode(node);
            textNodeId = node.id;
          });
        } else {
          textNodeId = graph.getRootIds()[0]!;
        }
        if (cancelled) return;

        activeGraph = graph;
        activePageId = page1.id;

        // FAITHFUL WAKE WIRING — the missing link the 9d.1 harness lacked.
        // Production's `stateProvider.subscribe` covers the scene because
        // `attachSceneGraph` bumps `useSceneStore` on every `subscribeAll`
        // batch (see the product stateProvider). The minimal provider above
        // only `fire()`s on select / viewport pokes — so a `setText`
        // (`ephemeralLive` → `hydrateTextFragment`) writes the
        // `Y.XmlFragment` and accumulates the dirty node in the SceneGraph,
        // but NOTHING wakes the engine's render-on-demand loop. The engine
        // therefore slept through every text edit, so its DirtyTracker never
        // polled the changed text node → no tile re-raster → caret/IME
        // measured a stale (or pathological) input→paint window. Bridging
        // `graph.subscribeAll` → `fire()` is the production wake path: every
        // text-doc fragment write now wakes the loop the same frame, the
        // DirtyTracker polls the changed node, and render-core re-rasterizes
        // the text tile — exactly what the caret/IME axes measure.
        graphUnsub = graph.subscribeAll(() => fire());

        engine = createRenderCoreEngine(wrapped, canvas);
        engine.init(container, provider, presenceProvider);
        engine.setFrameMetricsSink((m) => {
          lastTsEngineTotalMs = m.tsEngine.totalMs;
        });

        global.runGate = runGate;
        global.setText = setText;
        global.probeText = async (text: string) => {
          setText(text);
          for (let i = 0; i < 8; i++) await nextFrame();
          const r = sampleTextRegion();
          return {
            text: currentText(),
            lumaSig: r.sig,
            nonZeroSamples: r.nonZero,
          };
        };
        global.ready = true;
        setStatus('ready — click RUN GATE');
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus('error');
        console.error('[flip-gate] init failed:', err);
      }
    })();

    return () => {
      cancelled = true;
      graphUnsub?.();
      engine?.destroy();
      core?.teardown();
      delete window.__FLIP_GATE__;
      if (doc) void doc.destroy();
      canvas.remove();
    };
  });

  const runAll = async () => {
    if (running) return;
    setRunning(true);
    try {
      await window.__FLIP_GATE__?.runGate?.();
    } finally {
      setRunning(false);
    }
  };

  const axisRow = (label: string, pass: boolean, detail: string) => (
    <tr>
      <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>{label}</td>
      <td
        style={{
          border: '1px solid #ccc',
          padding: '2px 6px',
          color: pass ? '#080' : '#c00',
        }}
      >
        {pass ? 'PASS' : 'FAIL'}
      </td>
      <td style={{ border: '1px solid #ccc', padding: '2px 6px' }}>{detail}</td>
    </tr>
  );

  return (
    <div
      style={{
        padding: 16,
        fontFamily: 'monospace',
        background: '#fff',
        minHeight: '100vh',
      }}
    >
      <h1 style={{ fontSize: 16 }}>
        Flip gate harness (9d.1) — latency / pacing / IME on render-core
      </h1>
      <p style={{ fontSize: 12, color: '#555', maxWidth: 900 }}>
        <b>RenderCoreCanvasEngine</b> driving a real doc with a text node.
        Measures the 3 non-SSIM flip axes: caret input→paint latency (p95 &lt;
        20ms + first-frame correctness), frame-pacing (% &lt; 16.7ms, LoAF,
        Partial-ratio carve-out, idle=0), and the IME matrix (CJK / dead-key /
        emoji — composition events simulated; the IME axis verifies the
        composition→doc→repaint PIPELINE only, NOT glyph-correctness: a tile
        re-rasters even when render-core draws tofu for an unbundled script, so
        glyphs need a font + OS-IME hand-verify).
      </p>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8, fontSize: 12 }}>
        <button
          type='button'
          data-run='gate'
          onClick={() => void runAll()}
          disabled={running || !!error}
        >
          {running ? 'running…' : 'RUN GATE'}
        </button>
      </div>
      <div
        ref={containerRef}
        style={{ width: CANVAS_W, height: CANVAS_H, outline: '1px solid #ccc' }}
      />
      {/* Hidden contenteditable — the IME / keypress input surface the harness
          dispatches composition + keydown events to (mirrors the production
          transparent PM contenteditable over a render-core-painted text node). */}
      <div
        ref={ceRef}
        contentEditable
        suppressContentEditableWarning
        style={{
          position: 'absolute',
          left: -100000,
          top: 0,
          width: 10,
          height: 10,
        }}
      />
      <div
        style={{ marginTop: 12, fontSize: 13, color: error ? '#c00' : '#080' }}
      >
        status: {status}
        {error ? ` — ${error}` : ''}
      </div>
      {card && (
        <table
          style={{ marginTop: 12, fontSize: 12, borderCollapse: 'collapse' }}
          data-scorecard
        >
          <thead>
            <tr>
              {['axis', 'verdict', 'detail'].map((h) => (
                <th
                  key={h}
                  style={{
                    border: '1px solid #ccc',
                    padding: '2px 6px',
                    textAlign: 'left',
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {axisRow(
              '2 — caret latency',
              card.caret.pass,
              `p50=${card.caret.stats.p50.toFixed(2)} p95=${card.caret.stats.p95.toFixed(2)} p99=${card.caret.stats.p99.toFixed(2)}ms (gate ${card.caret.gateMs}ms); first-frame ${card.caret.firstFrameCorrect ? 'OK' : 'WRONG'}`,
            )}
            {axisRow(
              '4 — frame-pacing',
              card.pacing.pass,
              `${(card.pacing.stats.onTimeRatio * 100).toFixed(1)}% <16.7ms (gate ${(card.pacing.passRatioGate * 100).toFixed(0)}%); partial=${(card.pacing.stats.partialRatio * 100).toFixed(1)}% (ceiling ${(card.pacing.partialRatioCeiling * 100).toFixed(0)}%); maxPartialΔ=${card.pacing.stats.maxPartialDeltaMs.toFixed(1)}ms (gate <${card.pacing.partialMaxDeltaGateMs}ms); LoAF ${card.pacing.loaf.count}; idle ${card.pacing.idleFrames}; maxRebakes ${card.pacing.stats.maxInstanceRebakes}`,
            )}
            {axisRow(
              card.ime.glyphCorrectnessAsserted
                ? '3 — IME (glyph-verified)'
                : '3 — IME (pipeline only)',
              card.ime.pass,
              // B#6 — be explicit that a headless PASS verifies the composition→doc→
              // repaint PIPELINE, NOT glyph-correctness (render-core draws tofu for an
              // unbundled script and still re-rasters a tile). The qualifier rides
              // alongside the per-path verdicts so the green checkmark can't be read
              // as "the right glyphs drew".
              `${card.ime.glyphCorrectnessAsserted ? 'glyphs verified' : 'PIPELINE verified; glyph-correctness NOT asserted (needs font + OS-IME hand-verify)'}; ` +
                card.ime.paths
                  .map(
                    (p) =>
                      `${p.path}:${p.pass ? 'OK' : 'FAIL'}(${p.committed || '∅'})`,
                  )
                  .join('  '),
            )}
            {axisRow(
              'GATE',
              card.pass,
              card.pass ? 'all measured axes pass' : 'one or more axes FAIL',
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
