import { errorMessage, type CompiledEntry, type EntryFunction } from './types';

let sequence = 0;

/**
 * Compile an entry body as a literal function by inserting a one-shot inline
 * `<script>`: the document CSP allows inline scripts and forbids `eval` /
 * `new Function`. A syntax error surfaces as a window `error` event while the
 * script is inserted; it is captured, suppressed and returned.
 */
export function compileEntryWithScript(win: Window, js: string): CompiledEntry {
  const name = `__crystalCompile${++sequence}`;
  const slots = win as unknown as Record<string, unknown>;
  let captured: EntryFunction | null = null;
  let failure: string | null = null;
  slots[name] = (fn: EntryFunction) => {
    captured = fn;
  };
  const onError = (event: ErrorEvent) => {
    if (failure === null) failure = errorMessage(event.error ?? event.message);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  win.addEventListener('error', onError, true);
  const script = win.document.createElement('script');
  script.text = `window.${name}((el, crystal) => {\n${js}\n});`;
  try {
    (win.document.head ?? win.document.documentElement).append(script);
  } finally {
    script.remove();
    win.removeEventListener('error', onError, true);
    delete slots[name];
  }
  const run: EntryFunction | null = captured;
  if (failure !== null)
    return { ok: false, message: `did not compile: ${failure}` };
  if (run === null) return { ok: false, message: 'did not compile' };
  return { ok: true, run };
}
