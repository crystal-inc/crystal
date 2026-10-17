import type { ResponsiveDocument } from '../responsiveModel';
import type { ResponsivePreview } from '../responsiveRuntime';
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

const sameEntry = (a: TwinBehaviorEntry, b: TwinBehaviorEntry): boolean =>
  a.js === b.js && a.nodeId === b.nodeId && a.enabled === b.enabled;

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
 * the entries whose code, node or enabled flag changed are cleaned up and run
 * again. Listens for `crystal:patch` / `crystal:viewport` from the parent
 * window only; everything else is ignored.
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
      return after !== undefined && sameEntry(entry, after);
    });
    const dirty = kept.length !== entries.length;
    if (dirty) behavior.setEntries(kept);
    // 2. Morph the body by key; elements leaving release their bindings.
    let result;
    try {
      result = morphByKey(main, previous, next, {
        beforeRemove: (element) => behavior.releaseWithin(element),
        syncOuterStyle: patch.model === null,
      });
    } catch (error) {
      // Put the previous entries back on whatever the DOM now is.
      behavior.reconcileTargets();
      if (dirty) behavior.setEntries(entries);
      throw error;
    }
    // 3. Style sheets, only when their text changed.
    if (swapStyle('data-crystal-look', patch.lookCss)) stats.lookSwaps++;
    if (swapStyle('data-crystal-behavior', patch.behaviorCss))
      stats.behaviorCssSwaps++;
    // 4. Layout model.
    const json = JSON.stringify(patch.model);
    if (responsive && patch.model && json !== modelJson) {
      responsive.replaceModel(patch.model);
      stats.modelReplacements++;
    } else if (
      responsive &&
      (result.changed.length > 0 ||
        result.added.length > 0 ||
        result.removed.length > 0)
    ) {
      responsive.relayout();
      stats.relayouts++;
    }
    modelJson = json;
    // 5. Rebind entries to replaced elements, then run new and changed ones.
    behavior.reconcileTargets();
    behavior.setEntries(patch.entries);
    entries = patch.entries;
    previous = next;
  }

  const runtime: TwinRuntime = {
    applyPatch(patch) {
      if (disposed) return;
      stats.patches++;
      try {
        apply(patch);
      } catch (error) {
        host.patchFailed(errorMessage(error));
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
    else runtime.setViewport(message.width, message.height);
  }
  win.addEventListener('message', onMessage);
  return runtime;
}
