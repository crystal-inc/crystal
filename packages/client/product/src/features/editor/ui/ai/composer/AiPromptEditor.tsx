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
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { baseKeymap, splitBlock } from 'prosemirror-commands';
import { history, undo, redo, closeHistory } from 'prosemirror-history';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { getClientHost, type PickedFile } from '@/platform';
import {
  agentDraftText,
  attachmentReference,
  splitAgentDraft,
} from '@/features/agent/domain/agentDraft';
import { type ResolveAttachmentPreview } from '../AiAttachmentTrigger';
import { AiInlineAttachment } from '../AiInlineAttachment';
import {
  CHAT_CLIPBOARD_NODE_SELECTOR,
  chatClipboardNodeDOM,
  parseChatClipboardNode,
  hasChatClipboardNodes,
} from '../clipboard/chatClipboardNodes';
import {
  captureAttachmentNodes,
  restoreAttachmentNodes,
} from '../clipboard/attachmentClipboard';
import './AiPromptEditor.css';

export interface AiPromptEditorHandle {
  focus(): void;
  removeAttachment(id: string): boolean;
  insertAttachments(
    attachments: readonly AiAttachmentRef[],
    position?: { x: number; y: number },
  ): void;
}

interface Props {
  resolvePreview?: ResolveAttachmentPreview;
  value: string;
  attachments: readonly AiAttachmentRef[];
  onChange(value: string): void;
  onDraftAttachmentsChange?(attachments: readonly AiAttachmentRef[]): void;
  onAttachFiles(files: readonly PickedFile[]): readonly AiAttachmentRef[];
  inputRef?: Ref<AiPromptEditorHandle>;
  autoFocus?: boolean;
  disabled: boolean;
  placeholder: string;
  descriptionId?: string;
  onKeyDown: KeyboardEventHandler<HTMLDivElement>;
  onBlur(): void;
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
    attachment: {
      inline: true,
      group: 'inline',
      atom: true,
      selectable: true,
      attrs: { id: {}, file: { default: null } },
      toDOM: (node) =>
        chatClipboardNodeDOM({
          type: 'attachment',
          attrs: node.attrs,
          text: node.attrs.file?.name ?? '',
        }),
      parseDOM: [
        {
          tag: `span${CHAT_CLIPBOARD_NODE_SELECTOR}`,
          getAttrs: (element) => parseChatClipboardNode(element, 'attachment'),
        },
      ],
    },
  },
});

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
            : schema.nodes.attachment.create({
                id: part.id,
                file: files.find((file) => file.id === part.id) ?? null,
              }),
        ),
      ),
    ),
  );
}
function draftText(doc: ProseMirrorNode): string {
  return doc.textBetween(0, doc.content.size, '\n', (node) =>
    attachmentReference(node.attrs.id),
  );
}

function pickedFiles(
  files: FileList | undefined | null,
): readonly PickedFile[] {
  return Array.from(files ?? []).map((file) => ({
    name: file.name,
    size: file.size,
    mediaType: file.type,
    toFile: async () => file,
  }));
}

/** ProseMirror owns selection, composition, clipboard and atomic reference undo. */
export function AiPromptEditor(props: Props) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const editor = useRef<EditorView | null>(null);
  const nextAttachmentViewId = useRef(0);
  const [attachmentViews, setAttachmentViews] = useState<
    readonly {
      key: string;
      dom: HTMLSpanElement;
      id: string;
      file: AiAttachmentRef | null;
    }[]
  >([]);
  const pendingAttachments = useRef<readonly AiAttachmentRef[]>([]);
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
    point?: { x: number; y: number },
  ) => {
    const view = editor.current;
    if (!view || latest.current.disabled || files.length === 0) return;
    pendingAttachments.current = files;
    let transaction = view.state.tr;
    const bounds = view.dom.getBoundingClientRect();
    const inside =
      point &&
      point.x >= bounds.left &&
      point.x <= bounds.right &&
      point.y >= bounds.top &&
      point.y <= bounds.bottom;
    const focused = view.hasFocus();
    const position =
      focused && inside
        ? view.posAtCoords({ left: point.x, top: point.y })?.pos
        : undefined;
    if (!focused) {
      transaction = transaction.setSelection(
        TextSelection.atEnd(transaction.doc),
      );
    } else if (position !== undefined)
      transaction = transaction.setSelection(
        TextSelection.near(transaction.doc.resolve(position)),
      );
    for (const file of files)
      transaction = transaction.replaceSelectionWith(
        schema.nodes.attachment.create({ id: file.id, file }),
      );
    view.dispatch(closeHistory(transaction).scrollIntoView());
    view.focus();
  };
  useImperativeHandle(props.inputRef, () => ({
    focus: () => editor.current?.focus(),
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
    const view = new EditorView(element, {
      state: EditorState.create({
        schema,
        doc: draftDocument(latest.current.value, latest.current.attachments),
        plugins: [
          history(),
          keymap({
            'Mod-z': undo,
            'Mod-Shift-z': redo,
            'Mod-y': redo,
            'Shift-Enter': splitBlock,
          }),
          keymap(baseKeymap),
        ],
      }),
      editable: () => !latest.current.disabled,
      attributes: () => ({
        role: 'textbox',
        'aria-label': 'Ask AI',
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
          let previousReferences = 0;
          let nextReferences = 0;
          view.state.doc.descendants((node) => {
            if (node.type.name === 'attachment') previousReferences++;
          });
          transaction.doc.descendants((node) => {
            if (node.type.name === 'attachment') nextReferences++;
          });
          if (nextReferences < previousReferences) closeHistory(transaction);
        }
        let next = view.state.apply(transaction);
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
          if (cleanup.docChanged)
            next = next.apply(cleanup.setMeta('addToHistory', false));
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
        captureAttachmentNodes(slice, allAttachments()),
      transformPasted: (slice) => restoreAttachmentNodes(slice),
      clipboardTextSerializer: (slice) =>
        agentDraftText(
          slice.content.textBetween(0, slice.content.size, '\n', (node) =>
            attachmentReference(node.attrs.id),
          ),
          allAttachments(),
        ),
      handlePaste(_view, event, slice) {
        const files = pickedFiles(event.clipboardData?.files);
        if (files.length) {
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
          const slice = new Slice(draftDocument(text).content, 1, 1);
          view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
          return true;
        }
        return false;
      },
      handleDrop(_view, event) {
        const files = pickedFiles(event.dataTransfer?.files);
        if (!files.length) return false;
        event.preventDefault();
        if (getClientHost().files.exposesLocalFileReferences) return true;
        insertAttachments(latest.current.onAttachFiles(files), {
          x: event.clientX,
          y: event.clientY,
        });
        return true;
      },
      nodeViews: {
        attachment(node) {
          const dom = document.createElement('span');
          dom.contentEditable = 'false';
          dom.className = 'ai-prompt-attachment';
          const attachmentView = {
            key: String(nextAttachmentViewId.current++),
            dom,
            id: String(node.attrs.id),
            file: node.attrs.file,
          };
          setAttachmentViews((current) => [...current, attachmentView]);
          return {
            dom,
            stopEvent: () => true,
            ignoreMutation: () => true,
            destroy: () => {
              if (editor.current)
                setAttachmentViews((current) =>
                  current.filter((item) => item !== attachmentView),
                );
            },
          };
        },
      },
    });
    editor.current = view;
    if (latest.current.autoFocus) view.focus();
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, []);
  useLayoutEffect(() => {
    const view = editor.current;
    if (!view) return;
    if (draftText(view.state.doc) !== props.value) {
      const doc = draftDocument(props.value, props.attachments);
      if (props.value === '')
        view.updateState(
          EditorState.create({ schema, doc, plugins: view.state.plugins }),
        );
      else {
        const from = view.state.doc.content.findDiffStart(doc.content);
        const end = view.state.doc.content.findDiffEnd(doc.content);
        if (from !== null && end)
          view.dispatch(
            view.state.tr
              .replace(
                from,
                Math.max(from, end.a),
                doc.slice(from, Math.max(from, end.b)),
              )
              .setMeta('addToHistory', false),
          );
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
  }, [props.disabled, props.placeholder, props.descriptionId]);
  const attachments = allAttachments(props.attachments);
  return (
    <>
      <div
        ref={mount}
        onKeyDownCapture={props.onKeyDown}
        onBlur={props.onBlur}
        className='ai-prompt-editor min-h-0 flex-1 overflow-y-auto text-title leading-6 text-foreground'
      />
      {attachmentViews.map(({ key, dom, id, file: original }) => {
        const index = attachments.findIndex((file) => file.id === id);
        const file = attachments[index] ?? original;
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
