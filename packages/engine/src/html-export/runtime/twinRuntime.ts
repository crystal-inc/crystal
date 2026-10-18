import type { ResponsiveDocument } from '../responsiveModel';
import type { ResponsivePreview } from '../responsiveRuntime';
import { sameTwinBehaviorEntry } from '../twin/behaviorEntry';
import { parseHostToTwinMessage } from '../twin/bridgeMessages';
import type { TwinBehaviorEntry, TwinPatch } from '../twin/types';
import type { BehaviorRuntime } from './behaviorRuntime';
import { morphByKey, validateMorphTarget } from './morphByKey';
import { errorMessage, type BehaviorHostAdapter } from './types';

export interface TwinRuntime {
  applyPatch(patch: TwinPatch): void;
  setViewport(width: number, height: number): void;
  readonly stats: {
    readonly patches: number;
    readonly lookSwaps: number;
    readonly behaviorCssSwaps: number;
    readonly modelReplacements: number;
    readonly relayouts: number;
    /** Patches whose layout stayed valid: swapped paint resized, no solve. */
    readonly repaints: number;
  };
  dispose(): void;
}

export interface TwinRuntimeEnv {
  readonly window: Window;
  readonly document: Document;
  readonly main: HTMLElement;
  readonly responsive: ResponsivePreview | null;
  readonly behavior: BehaviorRuntime;
  readonly host: BehaviorHostAdapter;
  readonly initial: {
    readonly lookCss: string;
    readonly behaviorCss: string;
    readonly model: ResponsiveDocument | null;
    readonly entries: readonly TwinBehaviorEntry[];
  };
  /**
   * A detached copy of `<main>` as exported, taken before the responsive
   * preview or any entry touched it. Default: a clone of `main` now.
   */
  readonly previous?: HTMLElement;
}


/** The `<style>` carrying `attribute`, created in `<head>` when missing. */
function styleElement(doc: Document, attribute: string): HTMLStyleElement {
  const found = doc.querySelector<HTMLStyleElement>(`style[${attribute}]`);
  if (found) return found;
  const style = doc.createElement('style');
  style.setAttribute(attribute, '');
  (doc.head ?? doc.documentElement).append(style);
  return style;
}

/**
 * Applies host patches to a booted twin without reloading it: elements of
 * unchanged occurrences keep their identity and page-script state, and only
 * the entries whose code, node, enabled flag or params changed are cleaned up and run
 * again. Listens for `crystal:patch` / `crystal:viewport` from the parent
 * window only; everything else is ignored (`crystal:inspect` is the host
 * adapter's).
 */
export function installTwinRuntime(env: TwinRuntimeEnv): TwinRuntime {
  const { window: win, document: doc, main, responsive, behavior, host } = env;
  let previous = env.previous ?? (main.cloneNode(true) as HTMLElement);
  let entries: readonly TwinBehaviorEntry[] = env.initial.entries;
  let modelJson = JSON.stringify(env.initial.model);
  const stats = {
    patches: 0,
    lookSwaps: 0,
    behaviorCssSwaps: 0,
    modelReplacements: 0,
    relayouts: 0,
    repaints: 0,
  };
  let disposed = false;

  /** `<main>` holding `bodyHtml`, parsed inertly: nothing in a template runs. */
  function parseBody(bodyHtml: string): HTMLElement {
    const template = doc.createElement('template');
    template.innerHTML = bodyHtml;
    const next = doc.createElement('main');
    next.append(template.content);
    return next;
  }

  function swapStyle(attribute: string, text: string): boolean {
    const style = styleElement(doc, attribute);
    if (style.textContent === text) return false;
    style.textContent = text;
    return true;
  }

  function apply(patch: TwinPatch): void {
    const next = parseBody(patch.bodyHtml);
    // Refuse a body that cannot be morphed before anything changes.
    validateMorphTarget(next);
    // 1. Clean up every entry that changed or vanished before the DOM moves,
    //    so a cleanup still finds the element it was given.
    const incoming = new Map(
      patch.entries.map((entry) => [entry.entryId, entry]),
    );
    const kept = entries.filter((entry) => {
      const after = incoming.get(entry.entryId);
      return after !== undefined && sameTwinBehaviorEntry(entry, after);
    });
    if (kept.length !== entries.length) behavior.setEntries(kept);
    let morphed = false;
    try {
      // 2. Morph the body by key. Elements leaving release their bindings,
      //    and a body whose behavior HTML or text block is replaced
      //    releases the bindings on it, so its entries run again on the new
      //    markup instead of holding listeners on detached elements.
      const result = morphByKey(main, previous, next, {
        beforeRemove: (element) => behavior.releaseWithin(element),
        beforePartsChange: (body) => behavior.releaseAt(body),
        syncOuterStyle: patch.model === null,
      });
      // The live DOM now holds `next`: it is the baseline of the next patch
      // whatever fails below, so a later patch reverting it is not skipped.
      previous = next;
      morphed = true;
      // 3. Style sheets, only when their text changed.
      if (swapStyle('data-crystal-look', patch.lookCss)) stats.lookSwaps++;
      if (swapStyle('data-crystal-behavior', patch.behaviorCss))
        stats.behaviorCssSwaps++;
      // 4. Layout. The solved geometry stays valid unless nodes came or
      //    went, a node was rebuilt whole (its new element carries the
      //    exported size), a text block was replaced, or the model changed in
      //    something the solver reads; then re-solve. A model change in
      //    paint alone (radius, borders) is adopted without a solve, and
      //    swapped paint layers are sized from the geometry already solved.
      //    The model is recorded only once applied, so a failed replacement
      //    is attempted again by the next patch.
      const json = JSON.stringify(patch.model);
      const structural =
        result.added.length > 0 ||
        result.removed.length > 0 ||
        result.rebuilt.length > 0 ||
        result.textChanged.length > 0;
      if (responsive) {
        const modelChanged = patch.model !== null && json !== modelJson;
        const paintKeys =
          modelChanged && !structural
            ? responsive.replacePaint(patch.model!)
            : modelChanged
              ? null
              : [];
        if (paintKeys === null) {
          // Cleared first: `replaceModel` may adopt the model and then throw
          // while solving, so the preview's model is unknown until it
          // returns. A cleared record makes the next patch replace it again
          // rather than trust a model that may not be the one bound.
          modelJson = '';
          responsive.replaceModel(patch.model!);
          stats.modelReplacements++;
        } else if (structural) {
          responsive.relayout();
          stats.relayouts++;
        } else if (paintKeys.length > 0 || result.changed.length > 0) {
          responsive.repaint([...paintKeys, ...result.changed]);
          stats.repaints++;
        }
      }
      modelJson = json;
    } finally {
      // 5. Whatever happened, run entries against the DOM as it now is: the
      //    patch's entries once its body landed, the previous ones otherwise.
      //    Released bindings and new targets are bound again here.
      behavior.reconcileTargets();
      if (morphed) entries = patch.entries;
      behavior.setEntries(entries);
    }
  }

  /** A patch that arrived while one was applying; only the latest is kept. */
  let queued: TwinPatch | null = null;
  let applying = false;

  function applyNow(patch: TwinPatch): void {
    stats.patches++;
    try {
      apply(patch);
    } catch (error) {
      host.patchFailed(errorMessage(error));
    }
  }

  const runtime: TwinRuntime = {
    applyPatch(patch) {
      if (disposed) return;
      // An entry or a layout callback can post a message that delivers a
      // patch synchronously; never interleave two applies.
      if (applying) {
        queued = patch;
        return;
      }
      applying = true;
      try {
        let current: TwinPatch | null = patch;
        while (current && !disposed) {
          queued = null;
          applyNow(current);
          current = queued;
        }
      } finally {
        applying = false;
        queued = null;
      }
    },
    setViewport(width, height) {
      if (disposed) return;
      main.style.width = `${width}px`;
      main.style.minHeight = `${height}px`;
      if (responsive) {
        responsive.relayout();
        stats.relayouts++;
      }
    },
    get stats() {
      return { ...stats };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      win.removeEventListener('message', onMessage);
    },
  };

  function onMessage(event: MessageEvent): void {
    if (event.source !== win.parent) return;
    const message = parseHostToTwinMessage(event.data);
    if (!message) return;
    if (message.type === 'crystal:patch') runtime.applyPatch(message.patch);
    else if (message.type === 'crystal:viewport')
      runtime.setViewport(message.width, message.height);
    // `crystal:inspect` belongs to the twin host adapter's inspect mode.
  }
  win.addEventListener('message', onMessage);
  return runtime;
}
