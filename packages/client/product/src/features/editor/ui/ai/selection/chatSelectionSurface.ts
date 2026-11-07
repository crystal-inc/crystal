interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Surface {
  content: HTMLElement;
  paint(range: Range | null): void;
  dispose(): void;
  count: number;
}
interface Painter {
  surfaces: Map<HTMLElement, Surface>;
  schedule(): void;
  dispose(): void;
}
const painters = new WeakMap<Document, Painter>();

/** Collect selected text and opaque inline widgets; container boxes are not text lines. */
function selectedRects(content: HTMLElement, selection: Range) {
  const rects: Rect[] = [];
  let hasText = false;
  const piece = content.ownerDocument.createRange();
  const add = (rect: Rect) => {
    if (rect.right > rect.left && rect.bottom > rect.top) rects.push(rect);
  };
  const visit = (node: Node) => {
    if (node instanceof Element && node.closest('[data-chat-selection-layer]'))
      return;
    if (!selection.intersectsNode(node)) return;
    if (node instanceof HTMLElement && node.matches('.chat-inline-node')) {
      piece.selectNodeContents(node);
      const { top, bottom } = piece.getBoundingClientRect();
      // The layout box includes inline margins and excludes clipped label overflow.
      const { left, right } = node.getBoundingClientRect();
      add({ left, right, top, bottom });
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      piece.selectNodeContents(node);
      if (selection.compareBoundaryPoints(Range.START_TO_START, piece) > 0)
        piece.setStart(selection.startContainer, selection.startOffset);
      if (selection.compareBoundaryPoints(Range.END_TO_END, piece) < 0)
        piece.setEnd(selection.endContainer, selection.endOffset);
      if (!piece.collapsed) {
        hasText = true;
        for (const rect of piece.getClientRects()) add(rect);
      }
      return;
    }
    for (const child of node.childNodes) visit(child);
  };
  visit(content);
  return { rects, hasText };
}

/** A single measured band per visual line covers both glyphs and inline widgets. */
function lineBands(rects: Rect[]): Rect[] {
  const lines: { top: number; bottom: number; pieces: Rect[] }[] = [];
  for (const rect of rects.sort((a, b) => a.top - b.top || a.left - b.left)) {
    const line = lines.find(
      (line) =>
        Math.min(line.bottom, rect.bottom) - Math.max(line.top, rect.top) >
        Math.min(line.bottom - line.top, rect.bottom - rect.top) / 2,
    );
    if (line) {
      line.top = Math.min(line.top, rect.top);
      line.bottom = Math.max(line.bottom, rect.bottom);
      line.pieces.push(rect);
    } else lines.push({ top: rect.top, bottom: rect.bottom, pieces: [rect] });
  }
  return lines.flatMap((line) => {
    const bands: Rect[] = [];
    for (const rect of line.pieces.sort((a, b) => a.left - b.left)) {
      const previous = bands.at(-1);
      if (previous && rect.left <= previous.right + 0.5)
        previous.right = Math.max(previous.right, rect.right);
      else
        bands.push({
          left: rect.left,
          right: rect.right,
          top: line.top,
          bottom: line.bottom,
        });
    }
    return bands;
  });
}

function surface(
  content: HTMLElement,
  host: HTMLElement,
  schedule: () => void,
): Surface {
  const document = content.ownerDocument;
  const layer = document.createElement('span');
  layer.setAttribute('data-chat-selection-layer', '');
  layer.setAttribute('aria-hidden', 'true');
  host.setAttribute('data-chat-selection-surface', '');
  host.prepend(layer);
  const resize = new ResizeObserver(schedule);
  resize.observe(content);
  const mutations = new MutationObserver((records) => {
    if (
      records.some(
        (record) =>
          !(
            record.target instanceof Element
              ? record.target
              : record.target.parentElement
          )?.closest('[data-chat-selection-layer]'),
      )
    )
      schedule();
  });
  mutations.observe(content, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  });
  return {
    content,
    count: 0,
    paint(range) {
      if (!range || !range.intersectsNode(content)) {
        host.removeAttribute('data-chat-selection-only-inline');
        if (layer.hasChildNodes()) layer.replaceChildren();
        return;
      }
      const { rects, hasText } = selectedRects(content, range);
      // WebKit applies the selection foreground to adjacent editable text
      // when the native range contains only non-editable inline references.
      host.toggleAttribute(
        'data-chat-selection-only-inline',
        !hasText && rects.length > 0,
      );
      const bounds = host.getBoundingClientRect();
      const scaleX = bounds.width / host.offsetWidth || 1;
      const scaleY = bounds.height / host.offsetHeight || 1;
      const fragment = document.createDocumentFragment();
      for (const rect of lineBands(rects)) {
        const band = document.createElement('span');
        band.style.cssText = `left:${(rect.left - bounds.left) / scaleX + host.scrollLeft - host.clientLeft}px;top:${(rect.top - bounds.top) / scaleY + host.scrollTop - host.clientTop}px;width:${(rect.right - rect.left) / scaleX}px;height:${(rect.bottom - rect.top) / scaleY}px`;
        fragment.append(band);
      }
      layer.replaceChildren(fragment);
    },
    dispose() {
      resize.disconnect();
      mutations.disconnect();
      layer.remove();
      host.removeAttribute('data-chat-selection-surface');
      host.removeAttribute('data-chat-selection-only-inline');
    },
  };
}

function painter(document: Document): Painter {
  const surfaces = new Map<HTMLElement, Surface>();
  const window = document.defaultView!;
  let frame: number | null = null;
  let disposed = false;
  const schedule = () => {
    if (disposed || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      const selection = document.getSelection();
      const range =
        selection?.rangeCount && !selection.isCollapsed
          ? selection.getRangeAt(0)
          : null;
      for (const surface of surfaces.values()) surface.paint(range);
    });
  };
  document.addEventListener('selectionchange', schedule);
  document.addEventListener('scroll', schedule, true);
  window.addEventListener('resize', schedule);
  document.fonts?.addEventListener('loadingdone', schedule);
  return {
    surfaces,
    schedule,
    dispose() {
      disposed = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', schedule);
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      document.fonts?.removeEventListener('loadingdone', schedule);
    },
  };
}

/** Lives with the inline nodes; no React renders or polling are needed while selecting. */
export function registerChatSelectionSurface(node: HTMLElement) {
  const editable = node.closest<HTMLElement>('[contenteditable=true]');
  const content = editable ?? node.closest('p') ?? node.parentElement!;
  const host = editable?.parentElement ?? content;
  const document = node.ownerDocument;
  let owner = painters.get(document);
  if (!owner) {
    owner = painter(document);
    painters.set(document, owner);
  }
  let current = owner.surfaces.get(content);
  if (!current) {
    current = surface(content, host, owner.schedule);
    owner.surfaces.set(content, current);
  }
  current.count++;
  owner.schedule();
  return () => {
    if (--current.count === 0) {
      current.dispose();
      owner.surfaces.delete(content);
    }
    if (!owner.surfaces.size) {
      owner.dispose();
      painters.delete(document);
    }
  };
}
