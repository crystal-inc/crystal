/**
 * Contracts of the in-page HTML runtime. Everything here runs inside the
 * exported document; nothing in this folder may reach the network or evaluate
 * code other than through a literal `<script>` (the document CSP forbids
 * `eval` and `new Function`).
 */

/** What an entry may return: run before the entry re-runs or its element leaves. */
export type EntryCleanup = () => void;

/** An entry's `js`, compiled as the body of this function. */
export type EntryFunction = (
  el: HTMLElement,
  crystal: CrystalApi,
) => void | EntryCleanup;

export type CompiledEntry =
  | { readonly ok: true; readonly run: EntryFunction }
  | { readonly ok: false; readonly message: string };

/** The `crystal` argument of an entry, and the unbound `window.crystal`. */
export interface CrystalApi {
  /** The nearest occurrence body of a node: same instance first, else the first in document order. */
  el(id: string): HTMLElement | null;
  /** Every occurrence body of a node, in document order. */
  els(id: string): HTMLElement[];
  /** Switch a retained instance variant locally; invalid or ambiguous targets return false. */
  setVariant(instanceId: string, variantId: string): boolean;
  navigate(frameId: string): void;
  back(): void;
  report(entryId: string, message: string): void;
  /** The calling entry's param values by key (`crystal.params.lift`); empty when unbound or without params. */
  readonly params: Readonly<Record<string, number | string | boolean>>;
  /** The calling entry's declared structural node IDs; empty when unbound. */
  readonly refs: Readonly<Record<string, string>>;
}

/** One problem the runtime reports to its host; '' ids mean unattributed. */
export interface RuntimeDiagnostic {
  readonly entryId: string;
  readonly nodeId: string;
  readonly message: string;
}

/**
 * The seam between the runtime and wherever the document is shown: the live
 * twin (postMessage) or a standalone file. The runtime never decides what a
 * navigation means; it asks its host.
 */
export interface BehaviorHostAdapter {
  /** `entryId` of the requesting entry, '' from the unbound `window.crystal`. */
  navigate(frameId: string, entryId: string): void;
  back(): void;
  report(diagnostic: RuntimeDiagnostic): void;
  /** Twin: posts `crystal:patch-failed`; standalone/console: `console.error`. */
  patchFailed(message: string): void;
  ready(): void;
  dispose(): void;
}

/** Diagnostic messages are truncated to this many UTF-16 units before reporting. */
export const MAX_DIAGNOSTIC_MESSAGE_LENGTH = 500;

/** A message for anything thrown, including errors from another realm. */
export function errorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const message: unknown = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  try {
    return String(error);
  } catch {
    return 'unknown error';
  }
}
