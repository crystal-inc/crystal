/**
 * Drives the REAL editor panels inside the snapshot iframe. The embed
 * (public/editor-embed.html) is the product's own DOM — its Layers panel and
 * Inspector, verbatim, with the product's own CSS. A static document cannot
 * update itself (its scripts are stripped), so the playground reaches in
 * through `contentDocument` (the iframe is same-origin) and patches exactly
 * the dynamic bits: layer rows, selection, and the inspector's values.
 *
 * Everything here operates on a plain `Document`, so the logic is testable
 * against the embed file without an iframe.
 */

export interface PanelRectLike {
  readonly id: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly labelW: number;
  readonly labelH: number;
  /** Layer display name; the captured row's own ("Rectangle") when absent. */
  readonly name?: string;
}

/** The captured layer row, kept as the cloning template per document. */
const rowTemplates = new WeakMap<Element, HTMLElement>();

function syncLayers(
  doc: Document,
  rects: readonly PanelRectLike[],
  selectedId: number | null,
): void {
  // The whole Layers panel exists only while something is ON the canvas —
  // baked hidden in the embed, shown with the first rect.
  const panel = doc.querySelector<HTMLElement>(
    '[aria-labelledby="sidebar-layers-heading"]',
  );
  if (panel) panel.style.display = rects.length > 0 ? '' : 'none';

  const tree = doc.querySelector('[role="tree"]');
  const container = tree?.firstElementChild;
  if (!container) return;

  let template = rowTemplates.get(container);
  if (!template) {
    const captured = container.querySelector<HTMLElement>('[data-layer-id]');
    if (!captured) return;
    template = captured.cloneNode(true) as HTMLElement;
    rowTemplates.set(container, template);
  }

  const rows = rects.map((rect) => {
    const row = template.cloneNode(true) as HTMLElement;
    // The captured row is baked hidden (the embed's initial state is "no
    // selection") — clones become the visible rows.
    row.style.removeProperty('display');
    row.setAttribute('data-layer-id', `playground-rect-${rect.id}`);
    row.setAttribute('data-panel-rect-id', String(rect.id));
    const item = row.querySelector<HTMLElement>('[role="treeitem"]');
    if (item) {
      const selected = rect.id === selectedId;
      item.setAttribute('aria-selected', selected ? 'true' : 'false');
      item.style.background = selected
        ? 'var(--panel-input-bg)'
        : 'transparent';
    }
    if (rect.name) {
      const label = row.querySelector<HTMLElement>('.whitespace-nowrap');
      if (label) label.textContent = rect.name;
      item?.setAttribute('aria-label', rect.name);
    }
    return row;
  });
  container.replaceChildren(...rows);
}

/** NEVER `instanceof` here: iframe elements belong to the IFRAME's realm,
    so the parent window's HTMLInputElement is a different class and the
    check silently fails in the browser (while passing in same-realm tests).
    Duck-type by tag instead. */
function setInput(input: Element | null, value: string): void {
  if (input?.tagName === 'INPUT') {
    (input as HTMLInputElement).value = value;
    input.setAttribute('value', value);
  }
}

/** The X/Y inputs carry no aria-label — only their `<label>X</label>`. */
function inputByLabelText(
  scope: Element,
  doc: Document,
  text: string,
): Element | null {
  for (const label of scope.querySelectorAll('label')) {
    if (label.textContent?.trim() === text) {
      return label.htmlFor ? doc.getElementById(label.htmlFor) : null;
    }
  }
  return null;
}

function syncInspector(
  doc: Document,
  selected: PanelRectLike | null,
  fill: string,
): void {
  const aside = doc.getElementById('canvas-inspector');
  if (!aside) return;

  if (!selected) {
    aside.style.display = 'none';
    aside.setAttribute('aria-hidden', 'true');
    return;
  }
  aside.style.display = '';
  aside.setAttribute('aria-hidden', 'false');

  setInput(inputByLabelText(aside, doc, 'X'), String(selected.labelX));
  setInput(inputByLabelText(aside, doc, 'Y'), String(selected.labelY));
  setInput(
    aside.querySelector('input[aria-label="Width"]'),
    String(selected.labelW),
  );
  setInput(
    aside.querySelector('input[aria-label="Height"]'),
    String(selected.labelH),
  );
  setInput(aside.querySelector('input[aria-label="Rotation"]'), '0');
  setInput(aside.querySelector('input[aria-label="Fill 1 opacity"]'), '100');

  const swatchButton = aside.querySelector<HTMLElement>(
    'button[aria-label="Fill 1 color"]',
  );
  if (swatchButton) {
    swatchButton.setAttribute('value', fill.toLowerCase());
    // The last inner span paints the color (the first is the alpha checker).
    // Same cross-realm rule as setInput: no instanceof on iframe elements.
    const paint = swatchButton.lastElementChild as HTMLElement | null;
    if (paint?.style) paint.style.background = fill;
    const hex = swatchButton.nextElementSibling;
    if (hex) hex.textContent = fill.toUpperCase();
  }
}

export function syncEditorPanels(
  doc: Document,
  rects: readonly PanelRectLike[],
  selectedId: number | null,
  fill: string,
): void {
  syncLayers(doc, rects, selectedId);
  syncInspector(
    doc,
    rects.find((rect) => rect.id === selectedId) ?? null,
    fill,
  );
}

/** The panel surfaces, for pointer routing: the playground must not draw
    under them, and a click on a layer row selects that rect. Coordinates
    are the embed's own (design-space px — the iframe lays out unscaled). */
export function panelHitAt(
  doc: Document,
  x: number,
  y: number,
): { kind: 'layer-row'; rectId: number } | { kind: 'panel' } | null {
  // The embed's own hit-testing answers "what sits at this point": the
  // drawable work surface resolves to its <canvas>, while EVERY piece of
  // floating chrome — the Layers panel, the Inspector, the task pill, the
  // zoom control — resolves to its own element. One rule covers all chrome,
  // present and future, instead of a per-panel selector list.
  if (typeof doc.elementFromPoint !== 'function') return null;
  const hit = doc.elementFromPoint(x, y);
  if (!hit || hit.tagName === 'CANVAS') return null;
  // A layout-less environment (jsdom) returns the root/body — no layout
  // means no answer, not "everything is chrome".
  if (hit === doc.body || hit === doc.documentElement) return null;
  const row = hit.closest?.<HTMLElement>('[data-panel-rect-id]');
  if (row)
    return { kind: 'layer-row', rectId: Number(row.dataset.panelRectId) };
  return { kind: 'panel' };
}
