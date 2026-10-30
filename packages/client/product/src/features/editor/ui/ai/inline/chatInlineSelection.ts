import { registerChatSelectionSurface } from '../selection/chatSelectionSurface';
/** Inline chat nodes are atomic in both the native selection and its visual highlight. */
interface InlineSelection {
  readonly nodes: Set<HTMLElement>;
  dispose(): void;
}
const documents = new WeakMap<Document, InlineSelection>();

function listen(document: Document): InlineSelection {
  const nodes = new Set<HTMLElement>();
  let dragging = false;
  let pointer: HTMLElement | null = null;
  // Native editors accept atomic endpoints only outside their non-editable node view.
  const boundary = (node: HTMLElement) =>
    node.closest<HTMLElement>('[contenteditable=false]') ?? node;
  const update = () => {
    const selection = document.getSelection();
    if (!selection?.rangeCount) {
      for (const node of nodes)
        node.removeAttribute('data-chat-inline-selected');
      return;
    }
    const anchor = selection.anchorNode;
    const onCanvas = (node: Node | null) =>
      (node instanceof Element ? node : node?.parentElement)?.closest(
        '[data-canvas-text-editor]',
      );
    if (
      !selection.isCollapsed &&
      anchor &&
      selection.focusNode &&
      !onCanvas(anchor) &&
      !onCanvas(selection.focusNode)
    ) {
      const range = selection.getRangeAt(0);
      const backwards =
        range.startContainer !== anchor ||
        range.startOffset !== selection.anchorOffset;
      const endpoint = (
        node: Node,
        offset: number,
        end: boolean,
      ): [Node, number] => {
        const element = node instanceof Element ? node : node.parentElement;
        const atom = element?.closest<HTMLElement>('.chat-inline-node');
        if (!atom || !nodes.has(atom) || !atom.parentNode)
          return [node, offset];
        const target = boundary(atom);
        if (!target.parentNode) return [node, offset];
        const index = Array.prototype.indexOf.call(
          target.parentNode.childNodes,
          target,
        );
        return [target.parentNode, index + (end ? 1 : 0)];
      };
      const [anchorNode, anchorOffset] = endpoint(
        anchor,
        selection.anchorOffset,
        backwards,
      );
      let [focusNode, focusOffset] = endpoint(
        selection.focusNode,
        selection.focusOffset,
        !backwards,
      );
      const target = pointer ? boundary(pointer) : null;
      if (dragging && target?.parentNode) {
        const bounds = document.createRange();
        bounds.selectNode(target);
        const after = bounds.comparePoint(anchorNode, anchorOffset) < 0;
        focusNode = target.parentNode;
        focusOffset =
          Array.prototype.indexOf.call(focusNode.childNodes, target) +
          (after ? 1 : 0);
      }
      if (
        anchorNode !== anchor ||
        anchorOffset !== selection.anchorOffset ||
        focusNode !== selection.focusNode ||
        focusOffset !== selection.focusOffset
      )
        selection.setBaseAndExtent(
          anchorNode,
          anchorOffset,
          focusNode,
          focusOffset,
        );
    }
    const range = selection.getRangeAt(0);
    for (const node of nodes)
      node.toggleAttribute(
        'data-chat-inline-selected',
        !selection.isCollapsed && range.intersectsNode(node),
      );
  };
  const down = () => {
    dragging = true;
    pointer = null;
  };
  const move = (event: PointerEvent) => {
    if (!dragging || !(event.buttons & 1)) return;
    const atom =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('.chat-inline-node')
        : null;
    pointer = atom && nodes.has(atom) ? atom : null;
    update();
  };
  const up = () => {
    update();
    dragging = false;
    pointer = null;
  };
  document.addEventListener('selectionchange', update);
  document.addEventListener('pointerdown', down);
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
  return {
    nodes,
    dispose() {
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
    },
  };
}

export function registerChatInlineNode(element: HTMLElement) {
  const document = element.ownerDocument;
  let binding = documents.get(document);
  if (!binding) {
    binding = listen(document);
    documents.set(document, binding);
  }
  binding.nodes.add(element);
  const releaseSurface = registerChatSelectionSurface(element);
  return () => {
    releaseSurface();
    binding.nodes.delete(element);
    if (!binding.nodes.size) {
      binding.dispose();
      documents.delete(document);
    }
  };
}
