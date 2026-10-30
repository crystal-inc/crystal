import type { CanvasViewStatePorts } from './canvasStateBinding';
import type { SelectionState } from '../stores/selection';

// Each canonical selection port owns one latest command publication intent.
// Weak ownership releases retired views; command admission replaces the prior intent.
const publicationIntents = new WeakMap<
  CanvasViewStatePorts['selection'],
  object
>();

/** Immutable command inputs with presentation writes owned by the admitted selection intent. */
export function captureCanvasCommandSelection(
  source: CanvasViewStatePorts['selection'],
  isCurrent: () => boolean,
): CanvasViewStatePorts['selection'] {
  const intent = {};
  publicationIntents.set(source, intent);
  const initial = source.getState();
  let expected = initial;
  let writable = true;
  const write = (action: () => void) => {
    const current = source.getState();
    if (
      !writable ||
      !isCurrent() ||
      publicationIntents.get(source) !== intent ||
      current.selection !== expected.selection ||
      current.selectionCommitVersion !== expected.selectionCommitVersion
    ) {
      writable = false;
      return;
    }
    action();
    expected = source.getState();
  };
  const actions: Pick<
    SelectionState,
    | 'select'
    | 'setSelection'
    | 'restoreSelection'
    | 'deselect'
    | 'clearSelection'
    | 'toggleSelect'
  > = {
    select: (...args) => write(() => source.getState().select(...args)),
    setSelection: (...args) =>
      write(() => source.getState().setSelection(...args)),
    restoreSelection: (...args) =>
      write(() => source.getState().restoreSelection(...args)),
    deselect: (...args) => write(() => source.getState().deselect(...args)),
    clearSelection: (...args) =>
      write(() => source.getState().clearSelection(...args)),
    toggleSelect: (...args) =>
      write(() => source.getState().toggleSelect(...args)),
  };
  return {
    ...source,
    getInitialState: () => ({ ...initial, ...actions }),
    getState: () => ({
      ...source.getState(),
      selection: initial.selection,
      ...actions,
    }),
  };
}
