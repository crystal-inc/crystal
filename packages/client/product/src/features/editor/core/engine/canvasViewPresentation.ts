import type { CanvasViewStatePorts } from './canvasStateBinding';

type SelectionPort = CanvasViewStatePorts['selection'];
interface ViewPresentation {
  readonly selection: SelectionPort;
}
// Each canonical view owns its transient presentation stack and wake listeners.
// These are runtime owners, not cached geometry; the weak view key bounds their lifetime.
const presentations = new WeakMap<
  SelectionPort,
  {
    entries: ViewPresentation[];
    listeners: Set<() => void>;
  }
>();
function owner(selection: SelectionPort) {
  let value = presentations.get(selection);
  if (!value) {
    value = { entries: [], listeners: new Set() };
    presentations.set(selection, value);
  }
  return value;
}
export function getCanvasViewPresentation(
  selection: SelectionPort,
): ViewPresentation | undefined {
  return presentations.get(selection)?.entries.at(-1);
}
/** Lend the native renderer another selection source; document/agent stores stay canonical. */
export function presentCanvasView(
  source: SelectionPort,
  selection: SelectionPort,
): () => void {
  const value = owner(source);
  const entry = { selection };
  const notify = () => value.listeners.forEach((listener) => listener());
  value.entries.push(entry);
  const stopSelection = selection.subscribe(() => {
    if (value.entries.at(-1) === entry) notify();
  });
  notify();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    stopSelection();
    const active = value.entries.at(-1) === entry;
    value.entries.splice(value.entries.indexOf(entry), 1);
    if (active) notify();
  };
}
export function subscribeCanvasViewPresentation(
  source: SelectionPort,
  listener: () => void,
): () => void {
  const value = owner(source);
  value.listeners.add(listener);
  return () => {
    value.listeners.delete(listener);
  };
}
