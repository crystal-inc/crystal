/**
 * Live reordering inside a horizontal strip of slots (tabs, chips): the
 * dragged slot rides the pointer while its siblings slide aside to show where
 * it will land, and on release everything settles without a jump.
 *
 * Every offset is computed from the slots' MEASURED boxes laid out in the
 * candidate order, so slots of different widths and margins land exactly
 * where the DOM will put them once that order is committed.
 */

/** One slot's measured box on the strip's row, in client pixels. */
export interface StripSlot {
  id: string;
  left: number;
  width: number;
  marginLeft: number;
  marginRight: number;
}

/**
 * How far each slot in `order` has to move from where it is measured to where
 * that order lays it out. A slot left out of `order` leaves its space to the
 * slots after it.
 */
export function stripOffsets(
  slots: readonly StripSlot[],
  gap: number,
  order: readonly string[],
): Map<string, number> {
  const byId = new Map(slots.map((slot) => [slot.id, slot]));
  const first = slots[0];
  const offsets = new Map<string, number>();
  if (!first) return offsets;
  let cursor = first.left - first.marginLeft;
  for (const id of order) {
    const slot = byId.get(id);
    if (!slot) continue;
    offsets.set(id, cursor + slot.marginLeft - slot.left);
    cursor += slot.marginLeft + slot.width + slot.marginRight + gap;
  }
  return offsets;
}

/**
 * Where the dragged slot lands among the others: before the first one whose
 * centre its own centre has not passed, given the dragged slot's current left.
 */
export function stripDropIndex(
  slots: readonly StripSlot[],
  sourceId: string,
  sourceLeft: number,
): number {
  const source = slots.find((slot) => slot.id === sourceId);
  if (!source) return -1;
  const centre = sourceLeft + source.width / 2;
  return slots.filter(
    (slot) => slot.id !== sourceId && slot.left + slot.width / 2 < centre,
  ).length;
}

/** `order` with `id` moved to `index` among the others. */
function placed(order: readonly string[], id: string, index: number): string[] {
  const rest = order.filter((value) => value !== id);
  rest.splice(index, 0, id);
  return rest;
}

export interface StripReorderSessionOptions {
  /** The strip's slots, in their current order. */
  items: readonly { id: string; element: HTMLElement }[];
  sourceId: string;
  /** Pointer position at the gesture's start. */
  startX: number;
  startY: number;
  /** The pointer this far past a horizontal end or below the slots tears off. */
  detachDistance?: number;
  /** A detached copy leaves its source slot in the strip. */
  keepSourceOnDetach?: boolean;
  /** Sibling slide and settle duration in ms. */
  durationMs?: number;
  /** Align the source to its insertion slot. The caller owns the drop area. */
  snapToSlot?: boolean;
}

export interface StripReorderState {
  /** Where the slot would land among the others, in their order. */
  index: number;
  /** The drag has torn off the strip. */
  detached: boolean;
  /** The pointer has pulled past the edge of the strip. */
  pulling: boolean;
  /** How close the pull is to tearing the tab off, from 0 to 1. */
  pullProgress: number;
  /** The order the strip would have if the slot landed now. */
  order: readonly string[];
}

/** A strong ease-out: slots respond to the pointer at once and settle softly. */
const EASING = 'cubic-bezier(0.23, 1, 0.32, 1)';
export const STRIP_DETACH_DISTANCE = 28;

/** Shared resistance for a tab that has started moving but is still in its strip. */
export function resolveStripPull({
  distance,
  dx = 0,
  dy,
  threshold = STRIP_DETACH_DISTANCE,
  reducedMotion = false,
}: {
  distance: number;
  dx?: number;
  dy: number;
  threshold?: number;
  reducedMotion?: boolean;
}) {
  const detached = distance >= threshold;
  const limit = reducedMotion || detached ? 0 : threshold / 4;
  const resist = (delta: number) =>
    Math.max(-limit, Math.min(limit, delta * 0.24));
  return {
    detached,
    progress: detached ? 1 : distance / threshold,
    x: resist(dx),
    y: resist(dy),
  };
}

/** Asked for less motion, slots still go where they belong — only instantly. */
function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * One drag inside a strip. It measures the slots once, at the start, and
 * from then on only writes `transform` on them; the caller commits the order
 * and calls `settle` so the slots come to rest where the committed DOM is.
 *
 * The dragged slot carries `data-strip-dragging`, plus `data-strip-detached`
 * while torn off, so the strip's own styles decide how a lifted slot looks.
 */
export class StripReorderSession {
  private readonly slots: StripSlot[];
  private readonly elements: Map<string, HTMLElement>;
  private readonly original: string[];
  private readonly gap: number;
  private readonly edges: { left: number; right: number; bottom: number };
  private readonly bounds: { min: number; max: number };
  private readonly duration: number;
  private readonly detachDistance: number;
  private readonly sourcePosition: string;
  private readonly options: StripReorderSessionOptions;
  private state: StripReorderState;

  constructor(options: StripReorderSessionOptions) {
    this.options = options;
    this.duration = prefersReducedMotion() ? 0 : (options.durationMs ?? 160);
    this.detachDistance = options.detachDistance ?? STRIP_DETACH_DISTANCE;
    this.elements = new Map(
      options.items.map((item) => [item.id, item.element]),
    );
    this.original = options.items.map((item) => item.id);
    this.slots = options.items.map(({ id, element }) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        id,
        left: rect.left,
        width: rect.width,
        marginLeft: parseFloat(style.marginLeft) || 0,
        marginRight: parseFloat(style.marginRight) || 0,
      };
    });
    const parent = options.items[0]?.element.parentElement;
    const parentStyle = parent ? getComputedStyle(parent) : null;
    this.gap = parseFloat(parentStyle?.columnGap ?? '') || 0;
    this.edges = {
      left: Math.min(...this.slots.map((slot) => slot.left)),
      right: Math.max(...this.slots.map((slot) => slot.left + slot.width)),
      bottom: Math.max(
        ...options.items.map(
          ({ element }) => element.getBoundingClientRect().bottom,
        ),
      ),
    };
    const first = this.slots[0];
    const last = this.slots[this.slots.length - 1];
    const source = this.slot(options.sourceId);
    this.bounds = {
      min: (first?.left ?? 0) - (source?.left ?? 0),
      max:
        (last ? last.left + last.width : 0) -
        (source ? source.left + source.width : 0),
    };
    this.state = {
      index: this.original.indexOf(options.sourceId),
      detached: false,
      pulling: false,
      pullProgress: 0,
      order: this.original,
    };
    for (const [id, element] of this.elements) {
      element.style.willChange = 'transform';
      element.style.transition =
        id === options.sourceId
          ? 'none'
          : `transform ${this.duration}ms ${EASING}`;
    }
    const sourceElement = this.elements.get(options.sourceId);
    this.sourcePosition = sourceElement?.style.position ?? '';
    sourceElement?.setAttribute('data-strip-dragging', '');
    if (sourceElement) {
      // Lifted above its siblings, which slide underneath it.
      sourceElement.style.position = this.sourcePosition || 'relative';
      sourceElement.style.zIndex = '20';
    }
  }

  private slot(id: string): StripSlot | undefined {
    return this.slots.find((slot) => slot.id === id);
  }

  /** Follow the pointer; returns where the slot would land now. */
  move(clientX: number, clientY: number): StripReorderState {
    const { sourceId, startX, startY, snapToSlot, keepSourceOnDetach } =
      this.options;
    const source = this.slot(sourceId);
    const sourceElement = this.elements.get(sourceId);
    if (!source || !sourceElement) return this.state;
    // Use the whole measured list, including its internal gaps. The strip's
    // container may continue through blank titlebar space after the last tab.
    const distance = Math.max(
      0,
      this.edges.left - clientX,
      clientX - this.edges.right,
      clientY - this.edges.bottom,
    );
    const pull = snapToSlot
      ? null
      : resolveStripPull({
          distance,
          dy: Math.max(0, clientY - startY),
          threshold: this.detachDistance,
          reducedMotion: this.duration === 0,
        });
    const detached = pull?.detached ?? false;
    // The slot is drawn no further than the strip's ends, but where it lands
    // follows the pointer: past the last slot is after it, whatever the widths.
    const pointerDx = clientX - startX;
    const dx = Math.min(this.bounds.max, Math.max(this.bounds.min, pointerDx));
    const index = detached
      ? this.original.indexOf(sourceId)
      : stripDropIndex(this.slots, sourceId, source.left + pointerDx);
    const order = placed(this.original, sourceId, index);
    const offsets = stripOffsets(
      this.slots,
      this.gap,
      detached && !keepSourceOnDetach
        ? order.filter((id) => id !== sourceId)
        : order,
    );
    for (const [id, element] of this.elements) {
      if (id === sourceId) continue;
      element.style.transform = `translateX(${offsets.get(id) ?? 0}px)`;
    }
    const sourceOffset =
      (detached && keepSourceOnDetach) || snapToSlot
        ? (offsets.get(sourceId) ?? 0)
        : dx;
    sourceElement.style.transform = `translateX(${sourceOffset}px)${pull?.y ? ` translateY(${pull.y}px)` : ''}`;
    if (detached)
      sourceElement.setAttribute(
        'data-strip-detached',
        keepSourceOnDetach ? 'copy' : '',
      );
    else sourceElement.removeAttribute('data-strip-detached');
    this.state = {
      index,
      detached,
      pulling: !snapToSlot && distance > 0,
      pullProgress: pull?.progress ?? 0,
      order,
    };
    return this.state;
  }

  /**
   * End the gesture. With the order the caller committed, keep every slot
   * where it shows until the DOM follows that order, then hand the dragged
   * slot back to the layout with a short slide. Without one, everything
   * slides back to where it started.
   */
  settle(committedOrder?: readonly string[]): void {
    const { sourceId } = this.options;
    const sourceElement = this.elements.get(sourceId);
    sourceElement?.removeAttribute('data-strip-detached');
    if (!committedOrder || committedOrder.join() === this.original.join()) {
      this.animateHome();
      return;
    }
    const visual = sourceElement?.getBoundingClientRect();
    let frames = 0;
    const wait = () => {
      if (!this.domFollows(committedOrder) && frames++ < 30) {
        requestAnimationFrame(wait);
        return;
      }
      for (const element of this.elements.values()) {
        element.style.transition = 'none';
        element.style.transform = '';
      }
      if (sourceElement && visual) {
        const settled = sourceElement.getBoundingClientRect();
        const from = `translate(${visual.left - settled.left}px, ${visual.top - settled.top}px)`;
        sourceElement.animate?.([{ transform: from }, { transform: 'none' }], {
          duration: this.duration,
          easing: EASING,
        });
      }
      this.release();
    };
    wait();
  }

  /** Abandon the gesture: every slot slides back to its starting place. */
  cancel(): void {
    this.elements
      .get(this.options.sourceId)
      ?.removeAttribute('data-strip-detached');
    this.animateHome();
  }

  /** Release a projected strip before switching targets or committing its DOM order. */
  reset(): void {
    for (const element of this.elements.values()) element.style.transform = '';
    this.elements
      .get(this.options.sourceId)
      ?.removeAttribute('data-strip-detached');
    this.release();
  }

  private animateHome(): void {
    for (const element of this.elements.values()) {
      element.style.transition = `transform ${this.duration}ms ${EASING}`;
      element.style.transform = '';
    }
    setTimeout(() => this.release(), this.duration);
  }

  private domFollows(order: readonly string[]): boolean {
    const elements = order
      .map((id) => this.elements.get(id))
      .filter((element): element is HTMLElement => element !== undefined);
    return elements.every(
      (element, index) =>
        index === 0 ||
        !!(
          elements[index - 1]!.compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING
        ),
    );
  }

  private release(): void {
    for (const element of this.elements.values()) {
      element.style.transition = '';
      element.style.willChange = '';
      element.style.zIndex = '';
    }
    const source = this.elements.get(this.options.sourceId);
    source?.removeAttribute('data-strip-dragging');
    if (source) source.style.position = this.sourcePosition;
  }
}
