/**
 * The hero canvas at work: under a view that never moves, beside Lumen's
 * finished landing page, the agent designs its mobile page section by section
 * and three variants of the hero, then reviews the board.
 *
 * Everything is a function of scene time: what is on the board and in the
 * Layers card, and the agent's overlay (presence spans).
 */
import { mountAgentCanvas, type CanvasBox } from '../kit/chrome/agent-canvas';
import type { SceneDefinition } from '../kit/runtime/clock';
import {
  between,
  cameraAt,
  markStart,
  presence,
  type CameraShot,
  type CameraView,
  type PresenceSpan,
} from '../kit/runtime/timeline';

/** The agent reviews the finished board. */
const REVIEW_AT = 8900;
/** The desktop page is selected once the board is reviewed. */
const SELECTED = 'desktop';
const SELECT_FROM = 10500;
const SELECT_TO = 13700;
/** Everything is made by now; the board holds still until it leaves. */
const DONE_AT = 10700;
/** The board fades in and, its loop done, out. */
const FADE_IN_MS = 450;
const FADE_OUT_AT = 14100;
const FADE_OUT_MS = 600;
export const HERO_DURATION = FADE_OUT_AT + FADE_OUT_MS + 200;

/** A tile arrives over this long, rising this far (world px). */
const TILE_MS = 450;
const TILE_RISE = 6;
/** The empty frame shows first; its content begins after it. */
const FRAME_LEAD_MS = 350;

const union = (boxes: CanvasBox[]): CanvasBox => {
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
};

/**
 * The one view, near enough to read: the desktop and mobile pages whole in
 * width beside the Layers card, the hero variants running on past the window.
 */
export const HERO_CAMERA: CameraShot[] = [{ at: 0, x: 272, y: 32, zoom: 0.34 }];

const easeOut = (p: number) => 1 - (1 - p) ** 3;
const clamp01 = (p: number) => Math.min(1, Math.max(0, p));

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`The hero editor page has no ${selector}`);
  return element;
}

interface Item {
  id: string;
  element: HTMLElement;
  box: CanvasBox;
  start: number;
  built: number;
  tiles: HTMLElement[];
  name: HTMLElement | null;
}

function readItem(element: HTMLElement, doc: Document): Item {
  const id = element.dataset.item ?? '';
  const px = (value: string) => Number.parseFloat(value) || 0;
  return {
    id,
    element,
    box: {
      x: px(element.style.left),
      y: px(element.style.top),
      width: px(element.style.width),
      height: px(element.style.height),
    },
    start: Number(element.dataset.start ?? -Infinity),
    built: Number(element.dataset.built ?? -Infinity),
    tiles: Array.from(element.querySelectorAll<HTMLElement>('.tile')),
    name: doc.querySelector<HTMLElement>(`[data-name-of="${id}"]`),
  };
}

const onScreen = (view: CameraView, box: CanvasBox): CanvasBox => ({
  x: view.x + box.x * view.zoom,
  y: view.y + box.y * view.zoom,
  width: box.width * view.zoom,
  height: box.height * view.zoom,
});

export function createHeroEditor(doc: Document): SceneDefinition {
  const world = required<HTMLElement>(doc, '.world');
  const screen = required<HTMLElement>(doc, '.screen');
  const selection = required<HTMLElement>(doc, '.selection');
  const selectionSize = required<HTMLElement>(doc, '.selection-size');
  const zoomLabel = required<HTMLElement>(doc, '.zoom .tabular-nums');
  const rows = Array.from(
    doc.querySelectorAll<HTMLElement>('.layers [data-layer]'),
  );
  const items = Array.from(
    world.querySelectorAll<HTMLElement>('[data-item]'),
    (element) => readItem(element, doc),
  );
  const byId = new Map(items.map((item) => [item.id, item]));
  const item = (id: string) => {
    const found = byId.get(id);
    if (!found) throw new Error(`The hero board has no ${id}`);
    return found;
  };

  // The camera at the moment being drawn; the overlay reads it to place itself.
  let view: CameraView = cameraAt(HERO_CAMERA, 0);

  const made = items.filter((entry) => Number.isFinite(entry.start));
  made.forEach((entry) => entry.name && markStart(entry.name, entry.start));

  const over = (boxes: () => CanvasBox[]) =>
    mountAgentCanvas(screen, () => onScreen(view, union(boxes())));
  const board = over(() => items.map((entry) => entry.box));
  const spans: PresenceSpan[] = [
    ...made.map((entry) =>
      over(() => [entry.box]).working(entry.start, entry.built),
    ),
    board.scan('review', REVIEW_AT),
  ];
  const overlay = presence(spans);

  const selected = item(SELECTED);
  selectionSize.textContent = `${selected.box.width} × ${selected.box.height}`;

  return {
    id: 'hero-editor',
    duration: HERO_DURATION,
    still: DONE_AT + 1000,
    loop: true,
    labels: {
      start: 0,
      mobile: item('mobile').start,
      variants: item('hero-split').start,
      review: REVIEW_AT,
      chosen: SELECT_FROM,
      done: DONE_AT,
      leaving: FADE_OUT_AT,
    },
    render(t) {
      view = cameraAt(HERO_CAMERA, t);
      world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
      world.style.opacity = String(
        t < FADE_IN_MS
          ? easeOut(t / FADE_IN_MS)
          : 1 - easeOut(clamp01((t - FADE_OUT_AT) / FADE_OUT_MS)),
      );
      screen.style.opacity = world.style.opacity;
      zoomLabel.textContent = `${Math.round(view.zoom * 100)}%`;

      for (const entry of items) {
        const shown = t >= entry.start;
        entry.element.hidden = !shown;
        // The tiles arrive one after another between the empty frame and done.
        const span = Math.max(
          0,
          entry.built - entry.start - FRAME_LEAD_MS - TILE_MS,
        );
        entry.tiles.forEach((tile, index) => {
          const from =
            entry.start +
            FRAME_LEAD_MS +
            (entry.tiles.length > 1
              ? (span * index) / (entry.tiles.length - 1)
              : 0);
          const p = Number.isFinite(entry.start)
            ? easeOut(clamp01((t - from) / TILE_MS))
            : 1;
          tile.style.opacity = String(p);
          tile.style.translate = `0 ${(1 - p) * TILE_RISE}px`;
        });
        if (entry.name) {
          const box = onScreen(view, entry.box);
          entry.name.style.left = `${box.x}px`;
          entry.name.style.top = `${box.y}px`;
          entry.name.style.setProperty('--name-width', `${box.width}px`);
          entry.name.hidden = !shown;
          entry.name.toggleAttribute(
            'data-working',
            between(t, entry.start, entry.built),
          );
          entry.name.toggleAttribute(
            'data-selected',
            entry.id === SELECTED && between(t, SELECT_FROM, SELECT_TO),
          );
        }
      }

      for (const row of rows) {
        const of = byId.get(row.dataset.layer ?? '');
        row.toggleAttribute('data-shown', Boolean(of && t >= of.start));
        row.toggleAttribute(
          'data-selected',
          row.dataset.layer === SELECTED && between(t, SELECT_FROM, SELECT_TO),
        );
      }

      // Placed on every moment, shown or not, so the page is the same however it was reached.
      selection.toggleAttribute(
        'data-shown',
        between(t, SELECT_FROM, SELECT_TO),
      );
      const chosen = onScreen(view, selected.box);
      Object.assign(selection.style, {
        left: `${chosen.x}px`,
        top: `${chosen.y}px`,
        width: `${chosen.width}px`,
        height: `${chosen.height}px`,
      });

      overlay.sync(t);
    },
  };
}
