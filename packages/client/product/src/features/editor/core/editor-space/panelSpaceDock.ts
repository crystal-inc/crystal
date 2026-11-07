import {
  isPanelSpacePane,
  panelSpaceContentRect,
  panelSpaceRects,
  type PanelSpacePaneId,
  type PanelSpaceSplit,
} from './panelSpacePanes';
import { StripReorderSession } from '@repo/ui-kit/list/drag';
import {
  sameViewResource,
  type EditorViewResource,
} from '../editor-tabs/editorTabs';
import type { EditorPaneContent } from '../workspace/EditorSpaceContext';
import { canvasPageResource } from './editorSpace';

export type SpaceSplitPlacement = 'left' | 'right' | 'below';
/** A rectangle in window coordinates. */
export interface ClientRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
type SpaceDockTarget =
  | { kind: 'split'; placement: SpaceSplitPlacement }
  | { kind: 'pane'; paneId: PanelSpacePaneId };
type SpaceTabStripDrop = {
  kind: 'strip';
  paneId: PanelSpacePaneId;
  before?: string;
};
export type SpaceTabDrop = SpaceDockTarget | SpaceTabStripDrop;

export interface SpaceDockCard {
  target: SpaceDockTarget;
  position: SpaceSplitPlacement;
  rect: ClientRect;
  hit: boolean;
}

export interface SpaceDockTab {
  title: string;
  slot?: ClientRect;
  browser?: boolean;
  rect: ClientRect;
  from?: ClientRect;
  spaceTab?: {
    active: boolean;
    closable: boolean;
  };
}

/** The cards start growing as soon as the pointer pulls away from the strip. */
export function spaceDockCardScale(progress: number, detached: boolean) {
  return detached ? 1 : 0.68 + 0.12 * Math.min(1, progress);
}

export function spaceDockCards(
  area: ClientRect,
  panes: readonly { id: string }[] | null,
  split: PanelSpaceSplit | undefined,
  inset: number,
  x: number,
  y: number,
  reducedMotion = false,
  armed = true,
): readonly SpaceDockCard[] {
  const count = panes?.length ?? 1;
  if (!count || area.width <= inset * 2 || area.height <= inset * 2) return [];
  const layout = panelSpaceRects(
    area.width - inset * 2,
    area.height - inset * 2,
    count === 1 ? 2 : 3,
    inset,
    split,
  );
  const targets: readonly SpaceDockTarget[] =
    count === 1
      ? [
          { kind: 'split', placement: 'left' },
          { kind: 'split', placement: 'right' },
        ]
      : [
          ...(panes ?? []).flatMap(({ id }) =>
            isPanelSpacePane(id) ? [{ kind: 'pane' as const, paneId: id }] : [],
          ),
          ...(count === 2
            ? [{ kind: 'split' as const, placement: 'below' as const }]
            : []),
        ];

  return targets.flatMap((target, index) => {
    const pane = panelSpaceContentRect(layout[index]!, inset);
    if (pane.width <= 0 || pane.height <= 0) return [];
    const width = Math.min(280, pane.width * 0.75);
    const height = Math.min(208, pane.height * 0.68);
    const cx = area.x + pane.left + pane.width / 2;
    const cy = area.y + pane.top + pane.height / 2;
    const dx = x - cx;
    const dy = y - cy;
    const attraction =
      reducedMotion || !armed ? 0 : Math.max(0, 1 - Math.hypot(dx, dy) / 300);
    const pull = (offset: number, available: number) => {
      const limit = Math.min(24, available / 2);
      return Math.max(-limit, Math.min(limit, offset * 0.6 * attraction));
    };
    const left = cx - width / 2 + pull(dx, pane.width - width);
    const top = cy - height / 2 + pull(dy, pane.height - height);
    return [
      {
        target,
        position: index === 0 ? 'left' : index === 1 ? 'right' : 'below',
        rect: { x: left, y: top, width, height },
        hit:
          armed &&
          x >= left &&
          x <= left + width &&
          y >= top &&
          y <= top + height,
      },
    ];
  });
}

export function findSpaceCanvasTab(
  tabs: readonly EditorPaneContent[],
  resource: EditorViewResource,
) {
  if (resource.kind !== 'canvas') return undefined;
  return tabs.find(({ adapter }) => {
    const canvas = canvasPageResource(adapter.descriptor.resource);
    return canvas && sameViewResource(canvas, resource);
  });
}

interface StripSource {
  id: string;
  title: string;
  width?: number;
  existingIn?: (paneId: PanelSpacePaneId) => string | undefined;
  liveSource?: Element;
}

/** The same slot projection as the titlebar, with a temporary slot for incoming tabs. */
export class SpaceTabStripDrag {
  private active: {
    strip: Element;
    right: number;
    slot: HTMLElement;
    slotId: string;
    placeholder: HTMLElement;
    showsSource: boolean;
    session?: StripReorderSession;
  } | null = null;

  move(
    x: number,
    y: number,
    source: StripSource,
  ): {
    target: SpaceTabStripDrop;
    rect: ClientRect;
    showsSource: boolean;
  } | null {
    const strip = document
      .elementFromPoint(x, y)
      ?.closest('[data-panel-space-tab-strip]');
    const paneId = strip?.closest<HTMLElement>('[data-panel-space-pane]')
      ?.dataset.panelSpacePane;
    if (this.active?.strip !== strip) this.clear();
    if (!strip || !paneId || !isPanelSpacePane(paneId)) return null;
    if (this.active && x > this.active.right) {
      this.clear();
      return null;
    }

    if (!this.active) {
      const placeholder = strip.querySelector<HTMLElement>(
        '[data-panel-space-tab-slot]',
      );
      if (!placeholder) return null;
      const items = Array.from(
        strip.querySelectorAll<HTMLElement>('[data-panel-space-tab]'),
      ).map((element) => ({ id: element.dataset.panelSpaceTab!, element }));
      const existingId = source.existingIn?.(paneId);
      const existing = items.find(
        (item) => item.id === (existingId ?? source.id),
      );
      const showsSource = !!existing && existing.element === source.liveSource;
      if (!showsSource) {
        placeholder.hidden = false;
        placeholder.textContent = source.title;
        if (source.width) placeholder.style.width = `${source.width}px`;
      }
      // A tab from another strip can land in the next slot.
      const last = showsSource ? items.at(-1)!.element : placeholder;
      const viewport = placeholder.closest('[role="tablist"]') ?? strip;
      const right = Math.min(
        last.getBoundingClientRect().right,
        viewport.getBoundingClientRect().right,
      );
      if (x > right || existing) resetStripSlot(placeholder);
      if (x > right) return null;

      const slot = existing?.element ?? placeholder;
      const slotId = existing?.id ?? source.id;
      const bounds = slot.getBoundingClientRect();
      const session = existingId
        ? undefined
        : new StripReorderSession({
            items: existing ? items : [...items, { id: slotId, element: slot }],
            sourceId: slotId,
            startX: bounds.left + bounds.width / 2,
            startY: y,
            snapToSlot: true,
          });
      if (!showsSource) slot.setAttribute('data-panel-space-tab-parked', '');
      this.active = {
        strip,
        right,
        slot,
        slotId,
        placeholder,
        session,
        showsSource,
      };
    }

    const { slot, slotId, session, showsSource } = this.active;
    const order = session?.move(x, y).order;
    const before = order?.[order.indexOf(slotId) + 1];
    const bounds = slot.getBoundingClientRect();
    return {
      target: { kind: 'strip', paneId, before },
      showsSource,
      rect: {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      },
    };
  }

  clear(): void {
    const active = this.active;
    if (!active) return;
    active.session?.reset();
    active.slot.removeAttribute('data-panel-space-tab-parked');
    resetStripSlot(active.placeholder);
    this.active = null;
  }
}

function resetStripSlot(slot: HTMLElement): void {
  slot.hidden = true;
  slot.style.width = '';
  slot.textContent = '';
}
