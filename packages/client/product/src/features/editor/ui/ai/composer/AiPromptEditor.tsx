import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEventHandler,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { Slice, Schema, type Node as ProseMirrorNode } from 'prosemirror-model';
import {
  EditorState,
  TextSelection,
  type Command,
  type SelectionBookmark,
} from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { baseKeymap, splitBlock } from 'prosemirror-commands';
import { history, undo, redo, closeHistory } from 'prosemirror-history';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { getClientHost, type PickedFile } from '@/platform';
import { getOptionalClientHost } from '@/platform/clientHostRegistry';
import { pickedFilesFromFileList } from '@/platform/pickedFilesFromFileList';
import {
  AGENT_DRAFT_MAX_CHARS,
  acceptsAgentDraftEdit,
  agentDraftText,
  attachmentReference,
  splitAgentDraft,
  type CanvasReferenceDraftState,
} from '@/features/agent/domain/agentDraft';
import { canvasReference, type CanvasReference } from '@repo/api-contracts';
import { AiInlineCanvasReference } from '../inline/AiInlineCanvasReference';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { type ResolveAttachmentPreview } from '../AiAttachmentTrigger';
import { AiInlineAttachment } from '../AiInlineAttachment';
import {
  CHAT_CLIPBOARD_NODE_SELECTOR,
  chatClipboardNodeDOM,
  parseChatClipboardNode,
  hasChatClipboardNodes,
} from '../clipboard/chatClipboardNodes';
import {
  captureComposerClipboard,
  restoreComposerClipboard,
} from '../clipboard/composerClipboard';
import { pickedPastedTextFile } from '../clipboard/pickedPastedTextFile';
import './AiPromptEditor.css';

const PROVISIONAL_CANVAS_REFERENCE = 'provisionalCanvasReference';
const SYNC_CONTROLLED_DRAFT = 'syncControlledDraft';

export interface AiPromptEditorHandle {
  focus(position?: 'end'): void;
  updateCanvasReference(
    reference: CanvasReference | null,
    restoring?: boolean,
  ): void;
  commitCanvasReference(): void;
  pruneCanvasReferences(
    documentId: string | undefined,
    readNodeLabel: (nodeId: string) => string | undefined,
  ): void;
  markSubmitted(): void;
  removeAttachment(id: string): boolean;
  insertAttachments(attachments: readonly AiAttachmentRef[]): void;
}

interface Props {
  resolvePreview?: ResolveAttachmentPreview;
  value: string;
  inputLabel?: string;
  attachments: readonly AiAttachmentRef[];
  onChange(value: string): void;
  onDraftAttachmentsChange?(attachments: readonly AiAttachmentRef[]): void;
  onAttachFiles?(files: readonly PickedFile[]): readonly AiAttachmentRef[];
  inputRef?: Ref<AiPromptEditorHandle>;
  canvasReferenceState?: CanvasReferenceDraftState;
  autoFocus?: boolean;
  disabled: boolean;
  placeholder: string;
  descriptionId?: string;
  onKeyDown: KeyboardEventHandler<HTMLDivElement>;
  onBlur(): void;
}

function referenceNodeSpec(
  type: string,
  attrs: Record<string, { default?: unknown }>,
  label: (node: ProseMirrorNode) => string,
) {
  return {
    inline: true,
    group: 'inline',
    atom: true,
    selectable: true,
    attrs,
    toDOM: (node: ProseMirrorNode) =>
      chatClipboardNodeDOM({ type, attrs: node.attrs, text: label(node) }),
    parseDOM: [
      {
        tag: `span${CHAT_CLIPBOARD_NODE_SELECTOR}`,
        getAttrs: (element: HTMLElement) =>
          parseChatClipboardNode(element, type),
      },
    ],
  };
}

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: {
      content: 'inline*',
      group: 'block',
      toDOM: () => ['p', 0],
      parseDOM: [{ tag: 'p' }],
    },
    text: { group: 'inline' },
    attachment: referenceNodeSpec(
      'attachment',
      { id: {}, file: { default: null } },
      (node) => node.attrs.file?.name ?? '',
    ),
    canvasReference: {
      ...referenceNodeSpec(
        'canvasReference',
        { reference: {}, documentKey: { default: null } },
        (node) => node.attrs.reference.label,
      ),
      selectable: false,
    },
  },
});

function stepOverCanvasReference(direction: -1 | 1, extend = false): Command {
  return (state, dispatch, view) => {
    const selection = state.selection;
    if (
      view?.composing ||
      !(selection instanceof TextSelection) ||
      (!extend && !selection.empty)
    )
      return false;
    const { $head } = selection;
    const node = direction === -1 ? $head.nodeBefore : $head.nodeAfter;
    if (node?.type !== schema.nodes.canvasReference) return false;
    const head = $head.pos + direction * node.nodeSize;
    dispatch?.(
      state.tr
        .setSelection(
          TextSelection.create(
            state.doc,
            extend ? selection.anchor : head,
            head,
          ),
        )
        .scrollIntoView(),
    );
    return true;
  };
}

function draftDocument(
  value: string,
  files: readonly AiAttachmentRef[] = [],
): ProseMirrorNode {
  return schema.nodes.doc.create(
    null,
    value.split('\n').map((line) =>
      schema.nodes.paragraph.create(
        null,
        splitAgentDraft(line).map((part) =>
          typeof part === 'string'
            ? schema.text(part)
            : 'canvas' in part
              ? schema.nodes.canvasReference.create({ reference: part.canvas })
              : schema.nodes.attachment.create({
                  id: part.id,
                  file: files.find((file) => file.id === part.id) ?? null,
                }),
        ),
      ),
    ),
  );
}
function serializeReference(node: ProseMirrorNode): string {
  return node.type === schema.nodes.canvasReference
    ? canvasReference(node.attrs.reference)
    : attachmentReference(node.attrs.id);
}

function draftText(doc: ProseMirrorNode): string {
  return doc.textBetween(0, doc.content.size, '\n', serializeReference);
}

function provisionalReference(state: EditorState, position: number) {
  const node = state.doc.nodeAt(position);
  if (node?.type !== schema.nodes.canvasReference) return null;
  return {
    offsetFromEnd: state.doc.content.size - position,
    baseText: draftText(
      state.tr.delete(position, position + node.nodeSize).doc,
    ),
  };
}

function pasteText(
  view: EditorView,
  text: string,
  bookmark?: SelectionBookmark,
): void {
  const slice = new Slice(draftDocument(text).content, 1, 1);
  const transaction = view.state.tr;
  if (bookmark) transaction.setSelection(bookmark.resolve(transaction.doc));
  transaction.replaceSelection(slice);
  if (bookmark && !view.state.selection.eq(bookmark.resolve(view.state.doc))) {
    transaction.setSelection(
      view.state.selection.map(transaction.doc, transaction.mapping),
    );
  }
  view.dispatch(transaction.scrollIntoView());
}

function nativePasteBookmark(state: EditorState): SelectionBookmark {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.empty)
    return selection.getBookmark();

  const range = (from: number, to: number): SelectionBookmark => ({
    map(mapping) {
      const start = mapping.map(from, 1);
      return range(start, Math.max(start, mapping.map(to, -1)));
    },
    resolve(doc: ProseMirrorNode) {
      return TextSelection.between(doc.resolve(from), doc.resolve(to));
    },
  });
  return range(selection.from, selection.to);
}

function canvasReferenceAt(doc: ProseMirrorNode, position: number) {
  if (position < 0 || position >= doc.content.size) return undefined;
  const node = doc.nodeAt(position);
  if (node?.type !== schema.nodes.canvasReference) return undefined;
  const reference: CanvasReference = node.attrs.reference;
  return reference;
}

function sameCanvasReference(
  a: CanvasReference,
  b: CanvasReference,
  documentId?: string,
): boolean {
  return (
    (a.source?.documentId ?? documentId) ===
      (b.source?.documentId ?? documentId) &&
    a.nodeIds.length === b.nodeIds.length &&
    a.nodeIds.every((id) => b.nodeIds.includes(id))
  );
}

function canvasReferenceIds(reference: CanvasReference) {
  return reference.nodeIds.map((id) =>
    reference.source ? JSON.stringify([reference.source.documentId, id]) : id,
  );
}

function hasCanvasReference(
  doc: ProseMirrorNode,
  reference: CanvasReference,
  documentId?: string,
): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found) return false;
    if (node.type !== schema.nodes.canvasReference) return;
    found = sameCanvasReference(node.attrs.reference, reference, documentId);
    return false;
  });
  return found;
}

/** ProseMirror owns selection, composition, clipboard and atomic reference undo. */
export function AiPromptEditor(props: Props) {
  const workspace = useOptionalWorkspaceDoc();
  const documentKey = useAgentDocumentKey(workspace?.id);
  const latest = useRef({ ...props, workspace, documentKey });
  useLayoutEffect(() => {
    latest.current = { ...props, workspace, documentKey };
  });
  const editor = useRef<EditorView | null>(null);
  const activeCanvasIds = useRef<readonly string[]>([]);
  const standaloneCanvasState = useRef<CanvasReferenceDraftState>({
    submittedIds: null,
  });
  const canvasState = () =>
    latest.current.canvasReferenceState ?? standaloneCanvasState.current;
  const nextReferenceViewId = useRef(0);
  const [referenceViews, setReferenceViews] = useState<
    readonly {
      key: string;
      dom: HTMLSpanElement;
      node: ProseMirrorNode;
    }[]
  >([]);
  const pendingAttachments = useRef<readonly AiAttachmentRef[]>([]);
  // What render numbers inserted files by until the parent's attachments
  // include them; the ref above serves handlers within the same task.
  const [shownPending, setShownPending] = useState<readonly AiAttachmentRef[]>(
    [],
  );
  const [shownFor, setShownFor] = useState(props.attachments);
  if (shownFor !== props.attachments) {
    setShownFor(props.attachments);
    setShownPending((files) =>
      files.filter(
        (file) => !props.attachments.some((current) => current.id === file.id),
      ),
    );
  }
  const nativePasteTargets = useRef(
    new Set<{ selection: SelectionBookmark }>(),
  );
  // Whether this draft's selection is one the user placed (it survives blur).
  const caretPlaced = useRef(false);
  const allAttachments = (current = latest.current.attachments) => {
    return [
      ...current,
      ...pendingAttachments.current.filter(
        (file) => !current.some((item) => item.id === file.id),
      ),
    ];
  };
  const insertAttachments = (
    files: readonly AiAttachmentRef[],
    bookmark?: SelectionBookmark,
  ) => {
    const view = editor.current;
    if (!view || latest.current.disabled || files.length === 0) return;
    pendingAttachments.current = files;
    setShownPending(files);
    let transaction = view.state.tr;
    // Files land at the caret the user left (a dropped file too, never at the
    // drop point; a native paste at the caret it was pasted at), after any
    // selected text rather than over it. A draft the user never entered has
    // no caret yet: append to it.
    const pasteSelection = bookmark?.resolve(transaction.doc);
    if (pasteSelection) {
      transaction.setSelection(pasteSelection);
    } else if (!view.hasFocus() && !caretPlaced.current) {
      transaction = transaction.setSelection(
        TextSelection.atEnd(transaction.doc),
      );
    } else if (!transaction.selection.empty) {
      transaction = transaction.setSelection(
        TextSelection.near(transaction.doc.resolve(transaction.selection.to)),
      );
    }
    for (const file of files)
      transaction = transaction.replaceSelectionWith(
        schema.nodes.attachment.create({ id: file.id, file }),
      );
    if (pasteSelection && !view.state.selection.eq(pasteSelection)) {
      transaction.setSelection(
        view.state.selection.map(transaction.doc, transaction.mapping),
      );
    }
    view.dispatch(closeHistory(transaction).scrollIntoView());
    if (!bookmark) view.focus();
  };
  useImperativeHandle(props.inputRef, () => ({
    focus: (position) => {
      const view = editor.current;
      if (!view) return;
      if (position === 'end')
        view.dispatch(
          view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)),
        );
      view.focus();
    },
    commitCanvasReference: () => {
      const state = canvasState();
      const view = editor.current;
      activeCanvasIds.current = [];
      if (!state.provisional || !view) return;
      state.provisional = null;
      latest.current.onChange(draftText(view.state.doc));
    },
    markSubmitted: () => {
      const state = canvasState();
      state.provisional = null;
      state.submittedIds = new Set(activeCanvasIds.current);
    },
    updateCanvasReference: (reference, restoring) => {
      const view = editor.current;
      if (!view || latest.current.disabled || view.composing) return;
      activeCanvasIds.current = reference ? canvasReferenceIds(reference) : [];
      const state = canvasState();
      const existingPosition = state.provisional
        ? view.state.doc.content.size - state.provisional.offsetFromEnd
        : null;
      const existingReference =
        existingPosition === null
          ? undefined
          : canvasReferenceAt(view.state.doc, existingPosition);
      const existing = existingReference ? existingPosition : null;
      if (reference) {
        const submitted = state.submittedIds;
        if (
          submitted?.size === reference.nodeIds.length &&
          canvasReferenceIds(reference).every((id) => submitted.has(id))
        )
          return;
        state.submittedIds = null;
        if (
          existingReference &&
          sameCanvasReference(
            existingReference,
            reference,
            latest.current.workspace?.id,
          )
        )
          return;
        if (
          restoring &&
          hasCanvasReference(
            view.state.doc,
            reference,
            latest.current.workspace?.id,
          )
        )
          reference = null;
      }
      if (existing === null && !reference) {
        state.provisional = null;
        return;
      }

      const position =
        existing ??
        (restoring
          ? TextSelection.atEnd(view.state.doc).to
          : view.state.selection.to);
      const transaction = view.state.tr;
      if (restoring) transaction.setMeta('addToHistory', false);
      if (reference) {
        transaction.setMeta(PROVISIONAL_CANVAS_REFERENCE, position);
        transaction.replaceWith(
          position,
          existing === null ? position : position + 1,
          schema.nodes.canvasReference.create({ reference }),
        );
        if (existing === null)
          transaction.setSelection(
            TextSelection.near(transaction.doc.resolve(position + 1)),
          );
      } else {
        transaction.delete(position, position + 1);
      }
      if (transaction.docChanged) view.dispatch(closeHistory(transaction));
    },
    pruneCanvasReferences: (documentId, readNodeLabel) => {
      const view = editor.current;
      if (!view) return;
      const provisional = canvasState().provisional;
      const provisionalPosition = provisional
        ? view.state.doc.content.size - provisional.offsetFromEnd
        : null;
      let keepProvisional = false;
      const transaction = view.state.tr;
      view.state.doc.descendants((node, position) => {
        if (node.type !== schema.nodes.canvasReference) return;
        const reference: CanvasReference = node.attrs.reference;
        if (
          (reference.source?.documentId ?? latest.current.workspace?.id) !==
          documentId
        ) {
          if (position === provisionalPosition) keepProvisional = true;
          return;
        }
        const nodes = reference.nodeIds.flatMap((id) => {
          const label = readNodeLabel(id);
          return label === undefined ? [] : [{ id, label }];
        });
        if (position === provisionalPosition && nodes.length)
          keepProvisional = true;
        if (nodes.length === reference.nodeIds.length) return;
        const mapped = transaction.mapping.map(position);
        if (!nodes.length) transaction.delete(mapped, mapped + node.nodeSize);
        else
          transaction.setNodeMarkup(mapped, undefined, {
            reference: {
              ...reference,
              nodeIds: nodes.map(({ id }) => id),
              label:
                nodes.length === 1 ? nodes[0].label : `${nodes.length} nodes`,
            },
          });
      });
      if (!transaction.docChanged) return;
      if (keepProvisional && provisionalPosition !== null)
        transaction.setMeta(
          PROVISIONAL_CANVAS_REFERENCE,
          transaction.mapping.map(provisionalPosition),
        );
      const remainingIds = new Set<string>();
      transaction.doc.descendants((node) => {
        if (node.type === schema.nodes.canvasReference)
          canvasReferenceIds(node.attrs.reference).forEach((id) =>
            remainingIds.add(id),
          );
      });
      activeCanvasIds.current = activeCanvasIds.current.filter((id) =>
        remainingIds.has(id),
      );
      // A document deletion is not an edit to undo in the chat composer.
      view.dispatch(closeHistory(transaction.setMeta('addToHistory', false)));
    },
    removeAttachment: (id) => {
      const view = editor.current;
      if (!view || latest.current.disabled) return false;
      const transaction = view.state.tr;
      view.state.doc.descendants((node, position) => {
        if (node.type.name === 'attachment' && node.attrs.id === id) {
          transaction.delete(
            transaction.mapping.map(position),
            transaction.mapping.map(position + node.nodeSize),
          );
        }
      });
      if (!transaction.docChanged) return false;
      view.dispatch(closeHistory(transaction));
      view.focus();
      return true;
    },
    insertAttachments,
  }));
  const mount = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const createReferenceView = (node: ProseMirrorNode) => {
      const dom = document.createElement('span');
      dom.contentEditable = 'false';
      dom.className = 'ai-prompt-reference';
      const referenceView = {
        key: String(nextReferenceViewId.current++),
        dom,
        node,
      };
      setReferenceViews((current) => [...current, referenceView]);
      return {
        dom,
        stopEvent: () => node.type === schema.nodes.attachment,
        ignoreMutation: () => true,
        destroy: () => {
          if (editor.current)
            setReferenceViews((current) =>
              current.filter((item) => item !== referenceView),
            );
        },
      };
    };
    const doc = draftDocument(latest.current.value, latest.current.attachments);
    let pendingNativePaste = Promise.resolve();
    const view = new EditorView(element, {
      state: EditorState.create({
        schema,
        doc,
        selection: TextSelection.atEnd(doc),
        plugins: [
          history(),
          keymap({
            'Mod-z': undo,
            'Mod-Shift-z': redo,
            'Mod-y': redo,
            'Shift-Enter': splitBlock,
            ArrowLeft: stepOverCanvasReference(-1),
            ArrowRight: stepOverCanvasReference(1),
            'Shift-ArrowLeft': stepOverCanvasReference(-1, true),
            'Shift-ArrowRight': stepOverCanvasReference(1, true),
          }),
          keymap(baseKeymap),
        ],
      }),
      editable: () => !latest.current.disabled,
      attributes: () => ({
        role: 'textbox',
        'aria-label': latest.current.inputLabel ?? 'Ask AI',
        'aria-multiline': 'true',
        'aria-disabled': String(latest.current.disabled),
        'data-placeholder': latest.current.placeholder,
        'aria-placeholder': latest.current.placeholder,
        ...(latest.current.descriptionId
          ? { 'aria-describedby': latest.current.descriptionId }
          : {}),
      }),
      dispatchTransaction(transaction) {
        if (transaction.docChanged) {
          const { doc } = transaction;
          if (
            doc.content.size > AGENT_DRAFT_MAX_CHARS &&
            !transaction.getMeta(SYNC_CONTROLLED_DRAFT) &&
            !acceptsAgentDraftEdit(
              transaction.before.textBetween(
                0,
                transaction.before.content.size,
                '\n',
                '',
              ),
              doc.textBetween(0, doc.content.size, '\n', ''),
            )
          ) {
            // Restore the DOM if the browser applied the edit before dispatch.
            view.updateState(view.state);
            return;
          }
          let previousReferences = 0;
          let nextReferences = 0;
          view.state.doc.descendants((node) => {
            if (node.isAtom && node.isInline && !node.isText)
              previousReferences++;
          });
          transaction.doc.descendants((node) => {
            if (node.isAtom && node.isInline && !node.isText) nextReferences++;
          });
          if (nextReferences < previousReferences) closeHistory(transaction);
        }
        let next = view.state.apply(transaction);
        for (const target of nativePasteTargets.current)
          target.selection = target.selection.map(transaction.mapping);
        const referencedFiles = new Map<string, AiAttachmentRef>();
        if (transaction.docChanged) {
          const available = new Map(
            allAttachments().map((file) => [file.id, file]),
          );
          const cleanup = next.tr;
          next.doc.descendants((node, position) => {
            if (node.type.name !== 'attachment') return;
            const file: AiAttachmentRef | undefined =
              available.get(node.attrs.id) ?? node.attrs.file;
            if (file) referencedFiles.set(file.id, file);
            else
              cleanup.delete(
                cleanup.mapping.map(position),
                cleanup.mapping.map(position + node.nodeSize),
              );
          });
          if (cleanup.docChanged) {
            for (const target of nativePasteTargets.current)
              target.selection = target.selection.map(cleanup.mapping);
            next = next.apply(cleanup.setMeta('addToHistory', false));
          }
          const position = transaction.getMeta(PROVISIONAL_CANVAS_REFERENCE);
          canvasState().provisional =
            typeof position === 'number'
              ? provisionalReference(next, cleanup.mapping.map(position))
              : null;
        }
        view.updateState(next);
        if (transaction.docChanged) {
          latest.current.onDraftAttachmentsChange?.([
            ...referencedFiles.values(),
          ]);
          latest.current.onChange(draftText(view.state.doc));
        }
      },
      transformCopied: (slice) =>
        captureComposerClipboard(
          slice,
          allAttachments(),
          latest.current.workspace,
          latest.current.documentKey,
        ),
      transformPasted: (slice) =>
        restoreComposerClipboard(
          slice,
          Boolean(latest.current.onAttachFiles),
          latest.current.documentKey,
        ),
      clipboardTextSerializer: (slice) =>
        agentDraftText(
          slice.content.textBetween(
            0,
            slice.content.size,
            '\n',
            serializeReference,
          ),
          allAttachments(),
        ),
      handleDOMEvents: {
        focus() {
          caretPlaced.current = true;
          return false;
        },
        paste(view, event) {
          const fileHost = getOptionalClientHost()?.files;
          const { documentKey, onAttachFiles, disabled } = latest.current;
          if (
            !onAttachFiles ||
            disabled ||
            view.composing ||
            hasChatClipboardNodes(event.clipboardData)
          )
            return false;

          // The native pasteboard can hold Finder file URLs that are absent
          // from WebKit's FileList. Snapshot the DOM fallback during the event.
          const browserFiles = pickedFilesFromFileList(
            event.clipboardData?.files,
          );
          const text = event.clipboardData?.getData('text/plain');
          if (!fileHost?.readClipboardFiles) {
            // Handle large plain-text pastes before ProseMirror parses them.
            const pastedFile = browserFiles.length
              ? null
              : pickedPastedTextFile(text);
            if (!pastedFile) return false;
            event.preventDefault();
            insertAttachments(onAttachFiles([pastedFile]));
            return true;
          }
          event.preventDefault();
          const target = { selection: nativePasteBookmark(view.state) };
          nativePasteTargets.current.add(target);
          const nativeFiles = fileHost.readClipboardFiles().catch(() => []);
          pendingNativePaste = pendingNativePaste.then(async () => {
            const read = await nativeFiles;
            const current = latest.current;
            if (
              !nativePasteTargets.current.delete(target) ||
              editor.current !== view ||
              current.documentKey !== documentKey ||
              current.disabled
            )
              return;
            const files = read.length ? read : browserFiles;
            const pastedFile = files.length ? null : pickedPastedTextFile(text);
            const attachments = pastedFile ? [pastedFile] : files;
            if (attachments.length && current.onAttachFiles) {
              insertAttachments(
                current.onAttachFiles(attachments),
                target.selection,
              );
            } else if (text) {
              pasteText(view, text, target.selection);
            }
          });
          return true;
        },
      },
      handlePaste(_view, event, slice) {
        const files = pickedFilesFromFileList(event.clipboardData?.files);
        if (files.length && latest.current.onAttachFiles) {
          event.preventDefault();
          insertAttachments(latest.current.onAttachFiles(files));
          return true;
        }
        if (hasChatClipboardNodes(event.clipboardData)) {
          event.preventDefault();
          view.dispatch(
            closeHistory(
              view.state.tr.replaceSelection(slice),
            ).scrollIntoView(),
          );
          return true;
        }
        const text = event.clipboardData?.getData('text/plain');
        if (text !== undefined) {
          event.preventDefault();
          pasteText(view, text);
          return true;
        }
        return false;
      },
      handleDrop(_view, event) {
        const files = pickedFilesFromFileList(event.dataTransfer?.files);
        if (!files.length || !latest.current.onAttachFiles) return false;
        event.preventDefault();
        if (getClientHost().files.exposesLocalFileReferences) return true;
        insertAttachments(latest.current.onAttachFiles(files));
        return true;
      },
      nodeViews: {
        attachment: createReferenceView,
        canvasReference: createReferenceView,
      },
    });
    editor.current = view;
    if (latest.current.autoFocus) view.focus();
    return () => {
      nativePasteTargets.current.clear();
      editor.current = null;
      view.destroy();
    };
  }, []);
  useLayoutEffect(() => {
    const view = editor.current;
    if (!view) return;
    if (draftText(view.state.doc) !== props.value) {
      const doc = draftDocument(props.value, props.attachments);
      if (props.value === '') {
        nativePasteTargets.current.clear();
        caretPlaced.current = false;
        canvasState().provisional = null;
        view.updateState(
          EditorState.create({ schema, doc, plugins: view.state.plugins }),
        );
      } else {
        // Another draft (a session or document switch) arrives while the user
        // is elsewhere: the caret they left belonged to the old one.
        if (!view.hasFocus()) caretPlaced.current = false;
        const from = view.state.doc.content.findDiffStart(doc.content);
        const end = view.state.doc.content.findDiffEnd(doc.content);
        if (from !== null && end) {
          const transaction = view.state.tr
            .replace(
              from,
              Math.max(from, end.a),
              doc.slice(from, Math.max(from, end.b)),
            )
            .setMeta('addToHistory', false)
            .setMeta(SYNC_CONTROLLED_DRAFT, true);
          const provisional = canvasState().provisional;
          if (provisional) {
            const offset = provisional.offsetFromEnd;
            const before = canvasReferenceAt(
              view.state.doc,
              view.state.doc.content.size - offset,
            );
            const position = transaction.doc.content.size - offset;
            const after = canvasReferenceAt(transaction.doc, position);
            if (before && after && sameCanvasReference(before, after))
              transaction.setMeta(PROVISIONAL_CANVAS_REFERENCE, position);
          }
          view.dispatch(transaction);
        }
      }
    }
  }, [props.value, props.attachments]);
  useLayoutEffect(() => {
    pendingAttachments.current = pendingAttachments.current.filter(
      (file) => !props.attachments.some((current) => current.id === file.id),
    );
  }, [props.attachments]);
  useLayoutEffect(() => {
    editor.current?.setProps({ editable: () => !props.disabled });
  }, [
    props.disabled,
    props.placeholder,
    props.descriptionId,
    props.inputLabel,
  ]);
  const attachments = [
    ...props.attachments,
    ...shownPending.filter(
      (file) => !props.attachments.some((current) => current.id === file.id),
    ),
  ];
  return (
    <>
      <div
        ref={mount}
        onKeyDownCapture={props.onKeyDown}
        onBlur={props.onBlur}
        className='ai-prompt-editor ai-chat-input-text text-title leading-6 text-foreground'
      />
      {referenceViews.map(({ key, dom, node }) => {
        if (node.type === schema.nodes.canvasReference)
          return createPortal(
            <AiInlineCanvasReference reference={node.attrs.reference} />,
            dom,
            key,
          );
        const index = attachments.findIndex(
          (file) => file.id === node.attrs.id,
        );
        const file = attachments[index] ?? node.attrs.file;
        if (!file) return null;
        return createPortal(
          <AiInlineAttachment
            attachment={file}
            number={index < 0 ? attachments.length + 1 : index + 1}
            resolvePreview={props.resolvePreview}
          />,
          dom,
          key,
        );
      })}
    </>
  );
}
