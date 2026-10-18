import type { EditorView } from 'prosemirror-view';
import { AllSelection, NodeSelection, TextSelection } from 'prosemirror-state';
import {
  getRelativeSelection,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from 'y-prosemirror';
import * as Y from 'yjs';

export const TEXT_EDITOR_BOOTSTRAP_TRANSACTION_META =
  'crystalTextEditorBootstrapTransaction';

export interface TextEditingOwner {
  readonly signal: AbortSignal;
  isCurrent(): boolean;
}

export interface TextEditingPresentation {
  readonly resumed: boolean;
  release(view: EditorView): void;
}

type Binding = Parameters<typeof getRelativeSelection>[0];
function readBinding(view: EditorView): Binding | undefined {
  const sync: { binding?: Binding } | undefined = ySyncPluginKey.getState(
    view.state,
  );
  return sync?.binding;
}

/** Only local editing intent survives presentation replacement. Content and
 * plugins are always reconstructed from the current canonical fragment. */
export class TextEditingSession {
  private snapshot: {
    marks: string | null;
    selection: { type: string; anchor: string; head: string } | null;
  } | null = null;
  private presentation: symbol | null = null;
  private fragment: Y.XmlFragment | null;
  private isCurrent: (() => boolean) | null;

  constructor(fragment: Y.XmlFragment, isCurrent: () => boolean) {
    this.fragment = fragment;
    this.isCurrent = isCurrent;
  }

  retire(): void {
    this.snapshot = null;
    this.presentation = null;
    this.fragment = null;
    this.isCurrent = null;
  }

  mount(view: EditorView): TextEditingPresentation {
    const token = Symbol();
    this.presentation = token;
    const current = () => {
      if (this.presentation !== token) return false;
      if (this.isCurrent?.()) return true;
      this.retire();
      return false;
    };
    const snapshot =
      current() && readBinding(view)?.type === this.fragment
        ? this.snapshot
        : null;
    if (snapshot) {
      const tr = view.state.tr;
      const binding = readBinding(view);
      const selection = snapshot.selection;
      if (binding?.type === this.fragment && selection) {
        const resolve = (position: string) =>
          relativePositionToAbsolutePosition(
            binding.doc,
            binding.type,
            Y.createRelativePositionFromJSON(JSON.parse(position)),
            binding.mapping,
          );
        if (selection.type === 'all') tr.setSelection(new AllSelection(tr.doc));
        else {
          const anchor = resolve(selection.anchor);
          const head = resolve(selection.head);
          if (anchor !== null && head !== null) {
            if (selection.type === 'node') {
              const node = tr.doc.nodeAt(anchor);
              if (node && NodeSelection.isSelectable(node))
                tr.setSelection(NodeSelection.create(tr.doc, anchor));
            } else
              tr.setSelection(
                TextSelection.between(
                  tr.doc.resolve(anchor),
                  tr.doc.resolve(head),
                ),
              );
          }
        }
      }
      tr.setStoredMarks(
        snapshot.marks === null
          ? null
          : JSON.parse(snapshot.marks).map((mark: unknown) =>
              view.state.schema.markFromJSON(mark),
            ),
      );
      view.dispatch(tr.setMeta(TEXT_EDITOR_BOOTSTRAP_TRANSACTION_META, true));
    }
    const capture = (active: EditorView) => {
      if (!current()) return;
      const binding = readBinding(active);
      if (binding?.type !== this.fragment) return;
      const relative = getRelativeSelection(binding, active.state);
      this.snapshot = {
        marks:
          active.state.storedMarks === null
            ? null
            : JSON.stringify(
                active.state.storedMarks.map((mark) => mark.toJSON()),
              ),
        selection: relative
          ? {
              type: relative.type,
              anchor: JSON.stringify(Y.relativePositionToJSON(relative.anchor)),
              head: JSON.stringify(Y.relativePositionToJSON(relative.head)),
            }
          : null,
      };
    };
    return {
      resumed: snapshot !== null,
      release: (active) => {
        try {
          capture(active);
        } finally {
          if (this.presentation === token) this.presentation = null;
        }
      },
    };
  }
}
