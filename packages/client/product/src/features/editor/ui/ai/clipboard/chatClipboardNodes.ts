import { generateId } from '@repo/shared';

/** HTML carries only an opaque key; files and other live resources stay in this app. */
const ATTRIBUTE = 'data-crystal-chat-node-v1';
export const CHAT_CLIPBOARD_NODE_SELECTOR = `[${ATTRIBUTE}]`;
export interface ChatClipboardNode {
  readonly type: string;
  readonly attrs: Readonly<Record<string, unknown>>;
  readonly text: string;
}
const mounted = new Map<string, ChatClipboardNode>();
let copied = new Map<string, ChatClipboardNode>();
const listeners = new WeakMap<Document, { count: number; dispose(): void }>();

function read(element: Element): ChatClipboardNode | undefined {
  const key = element.getAttribute(ATTRIBUTE);
  return key ? (copied.get(key) ?? mounted.get(key)) : undefined;
}

function capture(event: ClipboardEvent, document: Document) {
  const selection = document.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  copied = new Map();
  const range = selection.getRangeAt(0);
  const ancestor =
    range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
  const element = ancestor instanceof Element ? ancestor : null;
  const atom = element?.closest(CHAT_CLIPBOARD_NODE_SELECTOR);
  const fragment = atom ? atom.cloneNode(true) : range.cloneContents();
  const container = document.createElement('div');
  container.append(fragment);
  for (const node of container.querySelectorAll(CHAT_CLIPBOARD_NODE_SELECTOR)) {
    const key = node.getAttribute(ATTRIBUTE)!;
    const value = mounted.get(key);
    if (value) copied.set(key, value);
  }
  // ProseMirror supplies its own selection-aware HTML and cut transaction.
  if (
    !copied.size ||
    element?.closest('[contenteditable=true]') ||
    !event.clipboardData
  )
    return;
  event.clipboardData.setData('text/html', container.innerHTML);
  for (const node of container.querySelectorAll(CHAT_CLIPBOARD_NODE_SELECTOR)) {
    const value = read(node);
    if (value) node.replaceWith(document.createTextNode(value.text));
  }
  event.clipboardData.setData('text/plain', container.textContent ?? '');
  event.preventDefault();
  event.stopPropagation();
}

/** Register any inline chat node. Unmounting does not retire the last copied fragment. */
export function registerChatClipboardNode(
  element: HTMLElement,
  node: ChatClipboardNode,
) {
  const key = generateId();
  const document = element.ownerDocument;
  element.setAttribute(ATTRIBUTE, key);
  mounted.set(key, node);
  let binding = listeners.get(document);
  if (!binding) {
    const handler = (event: ClipboardEvent) => capture(event, document);
    document.addEventListener('copy', handler, true);
    document.addEventListener('cut', handler, true);
    binding = {
      count: 0,
      dispose() {
        document.removeEventListener('copy', handler, true);
        document.removeEventListener('cut', handler, true);
      },
    };
    listeners.set(document, binding);
  }
  binding.count++;
  return () => {
    mounted.delete(key);
    element.removeAttribute(ATTRIBUTE);
    if (--binding.count === 0) {
      binding.dispose();
      listeners.delete(document);
    }
  };
}

/** ProseMirror serializes every node through its schema, including future node kinds. */
export function chatClipboardNodeDOM(
  node: ChatClipboardNode,
): [string, Record<string, string>, string] {
  const key = generateId();
  copied.set(key, node);
  return ['span', { [ATTRIBUTE]: key }, node.text];
}

export function parseChatClipboardNode(element: HTMLElement, type: string) {
  const node = read(element);
  return node?.type === type ? node.attrs : false;
}

export function hasChatClipboardNodes(data: DataTransfer | null): boolean {
  const html = data?.getData('text/html');
  if (!html) return false;
  // Templates are inert: examining clipboard markup does not load images or run scripts.
  const template = document.createElement('template');
  template.innerHTML = html;
  return [
    ...template.content.querySelectorAll(CHAT_CLIPBOARD_NODE_SELECTOR),
  ].some((element) => read(element) !== undefined);
}
