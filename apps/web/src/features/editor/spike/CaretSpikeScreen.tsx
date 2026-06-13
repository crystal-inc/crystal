/**
 * THROWAWAY phase-5 GATE-2 caret spike — route `/spike-caret`.
 *
 * Proves the text-editing CARET can track SkParagraph-painted glyphs with low
 * latency and ZERO drift, the highest-risk gate of phase 5.
 *
 * Architecture under test:
 *   - render-core (Rust+Skia WASM) is the SINGLE authority for text LAYOUT +
 *     caret GEOMETRY. It paints the glyphs AND returns `caret_rect_for(pos)` from
 *     the SAME `SkParagraph` — so the caret can't drift from the painted text.
 *   - ProseMirror (TS) is the edit model + input capture only: a hidden,
 *     fully-transparent contenteditable that renders NO glyphs.
 *   - The visible caret is a DOM overlay div positioned from render-core's rect.
 *     Optimistic: advance on keydown, reconcile exact x on the next layout.
 *
 * Minimal by design. The production text subsystem (C.1–C.4) supersedes it.
 *
 * Playwright adjudication surface — `window.__caretSpike`:
 *   { ready, text, caretRect: {x,y,h}, lastKeyToCaretMs }
 * Type into the contenteditable (selector `#caret-pm [contenteditable]`).
 */
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { Schema } from 'prosemirror-model';
import { baseKeymap } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { loadRenderCore, type LoadedRenderCore } from './loadRenderCore';

const CANVAS_W = 900;
const CANVAS_H = 240;
const INITIAL_TEXT = 'The quick brown fox jumps over the lazy dog';

/** Plain-text schema: one block `paragraph` of inline `text`, no marks. */
const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: { content: 'text*', toDOM: () => ['p', 0] },
    text: {},
  },
});

interface CaretSpikeGlobal {
  ready: boolean;
  text: string;
  caretRect: { x: number; y: number; h: number };
  lastKeyToCaretMs: number;
}

declare global {
  interface Window {
    __caretSpike?: CaretSpikeGlobal;
  }
}

export function CaretSpikeScreen() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pmHostRef = useRef<HTMLDivElement | null>(null);
  const caretRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState('loading…');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useMountEffect(() => {
    const canvas = canvasRef.current;
    const pmHost = pmHostRef.current;
    const caretEl = caretRef.current;
    if (!canvas || !pmHost || !caretEl) return;

    // Size the canvas BACKING store at devicePixelRatio so Skia renders glyphs
    // at full device resolution (crisp on retina); CSS keeps it at CANVAS_W/H.
    // Without this the CSS-res backing is upscaled by the display → blurry text.
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(CANVAS_W * dpr);
    canvas.height = Math.round(CANVAS_H * dpr);

    let cancelled = false;
    let core: LoadedRenderCore | null = null;
    let view: EditorView | null = null;

    // `performance.now()` captured at the most recent keydown — the start of the
    // key→caret latency window. Reset to null once consumed by a caret update.
    let keydownAt: number | null = null;

    const global: CaretSpikeGlobal = {
      ready: false,
      text: INITIAL_TEXT,
      caretRect: { x: 0, y: 0, h: 0 },
      lastKeyToCaretMs: 0,
    };
    window.__caretSpike = global;

    /** PM doc position → text code-unit offset. Single paragraph: head − 1. */
    const headToTextPos = (v: EditorView): number => {
      const head = v.state.selection.head;
      // doc(0) paragraph-open(1) ... so the first text offset is PM pos 1.
      return Math.max(0, head - 1);
    };

    /** Position the visible caret div from render-core's rect for `pos`. */
    const reconcileCaret = (pos: number) => {
      if (!core || !caretEl) return;
      const rect = core.spikeCaretRect(pos);
      caretEl.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
      caretEl.style.height = `${rect.height}px`;
      global.caretRect = { x: rect.x, y: rect.y, h: rect.height };
      // Close the key→caret latency window if one is open.
      if (keydownAt != null) {
        const ms = performance.now() - keydownAt;
        keydownAt = null;
        global.lastKeyToCaretMs = ms;
        setLatencyMs(ms);
      }
    };

    /** Re-layout + repaint the glyphs for the current doc text, then reconcile. */
    const syncText = (v: EditorView) => {
      if (!core) return;
      const text = v.state.doc.textContent;
      global.text = text;
      core.spikeSetText(text, dpr);
      reconcileCaret(headToTextPos(v));
    };

    void (async () => {
      try {
        core = await loadRenderCore(canvas);
        if (cancelled) return;

        // Build the PM doc with the initial text and the cursor at the end.
        const doc = schema.node('doc', null, [
          schema.node('paragraph', null, [schema.text(INITIAL_TEXT)]),
        ]);
        const state = EditorState.create({
          doc,
          selection: TextSelection.atEnd(doc),
          plugins: [keymap(baseKeymap)],
        });

        view = new EditorView(pmHost, {
          state,
          dispatchTransaction(tr) {
            if (!view) return;
            const next = view.state.apply(tr);
            view.updateState(next);
            // On every transaction: re-layout glyphs + reconcile exact caret x.
            syncText(view);
          },
        });

        // Optimistic caret: on keydown, advance the caret immediately by a
        // nominal amount (hold last x, nudge right) BEFORE PM/layout runs, so the
        // caret never lags the keystroke visually. The following transaction
        // reconciles to render-core's exact rect.
        const ceDom = view.dom as HTMLElement;
        ceDom.addEventListener('keydown', (e) => {
          keydownAt = performance.now();
          // Only nudge for printable single-char keys + ArrowRight (forward motion).
          const printable = e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey;
          if ((printable || e.key === 'ArrowRight') && caretEl) {
            const nudge = 8; // ~half an Inter-24 advance; reconciled next frame.
            global.caretRect = { ...global.caretRect, x: global.caretRect.x + nudge };
            caretEl.style.transform = `translate(${global.caretRect.x}px, ${global.caretRect.y}px)`;
          }
        });

        // Caret visibility follows focus — a caret only belongs to text that is
        // being edited. Without this the blinking bar stays forever (the spike
        // has no blur handling otherwise). Starts hidden (see the div's initial
        // display:none); shown while the contenteditable holds focus.
        ceDom.addEventListener('focus', () => {
          if (caretEl) caretEl.style.display = 'block';
        });
        ceDom.addEventListener('blur', () => {
          if (caretEl) caretEl.style.display = 'none';
        });

        // Initial paint + caret placement.
        syncText(view);
        global.ready = true;
        setStatus('ready');
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          setError(msg);
          setStatus('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      view?.destroy();
      view = null;
      delete window.__caretSpike;
    };
  });

  return (
    <div style={{ padding: 16, fontFamily: 'monospace', background: '#fff', minHeight: '100vh' }}>
      <h1 style={{ fontSize: 16 }}>Caret spike — render-core SkParagraph caret tracking (GATE 2)</h1>
      <p style={{ fontSize: 12, color: '#555' }}>
        Click the text area and type / arrow-key. The caret div must sit exactly on a glyph
        boundary; the painted glyphs come from render-core, the caret rect from the same layout.
      </p>

      {/* Canvas (painted glyphs) + the transparent PM contenteditable + caret overlay,
          all stacked in one positioned container so they share a coordinate origin. */}
      <div
        style={{
          position: 'relative',
          width: CANVAS_W,
          height: CANVAS_H,
          border: '1px solid #ccc',
        }}
      >
        <canvas
          ref={canvasRef}
          style={{ position: 'absolute', inset: 0, width: CANVAS_W, height: CANVAS_H }}
        />
        {/* Transparent input-capture layer. Renders no visible glyphs.
            Positioned to overlap the painted text so native selection feels right. */}
        <div
          id="caret-pm"
          ref={pmHostRef}
          style={{
            position: 'absolute',
            inset: 0,
            color: 'transparent',
            caretColor: 'transparent',
            background: 'transparent',
            // Match Inter-24 metrics so the hidden text overlaps the painted glyphs.
            font: '24px Inter, sans-serif',
            // Align the hidden text's first line box with the Skia paint origin
            // (PAINT_ORIGIN_Y = 80). Measured: padding-top P → text-top ≈ P+1, and
            // Skia's line-box top is at y=80, so padding-top 80 lands the hidden
            // text on the painted glyphs (was 56 → ~24px too high, so native
            // selection + click-to-position landed above the visible text).
            padding: '80px 40px 0',
            lineHeight: '29px',
            outline: 'none',
            cursor: 'text',
          }}
        />
        {/* The visible caret — positioned from render-core's rect via transform. */}
        <div
          ref={caretRef}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: 2,
            height: 28,
            background: '#0d99ff',
            transform: 'translate(40px, 80px)',
            animation: 'caretBlink 1.06s step-end infinite',
            pointerEvents: 'none',
            // Hidden until the contenteditable is focused (focus/blur toggle it) —
            // a caret only shows while the text is being edited.
            display: 'none',
          }}
        />
      </div>

      <div
        id="caret-latency"
        style={{ marginTop: 12, fontSize: 14, color: error ? '#c00' : '#080' }}
      >
        status: {status}
        {error ? ` — ${error}` : ''}
        {latencyMs != null ? ` — lastKeyToCaretMs: ${latencyMs.toFixed(2)} ms` : ''}
      </div>

      <style>{`@keyframes caretBlink { 0%,50% { opacity: 1 } 50.01%,100% { opacity: 0 } }`}</style>
    </div>
  );
}
