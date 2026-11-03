/** Commit the focused control through its normal blur lifecycle before unmounting. */
export function settleOverlayFocus(surface: HTMLElement | null): void {
  const focused = surface?.ownerDocument.activeElement;
  if (focused instanceof HTMLElement && surface?.contains(focused))
    focused.blur();
}

export interface OverlayInteraction {
  readonly id: string;
  readonly parentId: string | null;
  readonly surface: HTMLElement | null;
  readonly trigger: Element | null;
  readonly canvasPress: boolean | ((event: MouseEvent) => boolean);
  /** Sampling owns the canvas press, including when the sampler is nested. */
  readonly canvasPassthrough: boolean;
  readonly dismiss: (event: PointerEvent) => void;
}

/** Active surfaces belong to one provider; registration ends with each surface. */
export function createOverlayInteractions() {
  const entries = new Map<string, OverlayInteraction>();
  let releasePress: (() => void) | undefined;

  function isDescendant(entry: OverlayInteraction, ancestor: string): boolean {
    let parent = entry.parentId;
    while (parent !== null) {
      if (parent === ancestor) return true;
      parent = entries.get(parent)?.parentId ?? null;
    }
    return false;
  }

  function consumePress(start: PointerEvent) {
    releasePress?.();
    const doc =
      start.target instanceof Node ? start.target.ownerDocument : null;
    if (!doc) return;
    const types = [
      'pointermove',
      'pointerup',
      'pointercancel',
      'mousedown',
      'mouseup',
      'click',
      'dblclick',
      'auxclick',
      'contextmenu',
    ] as const;
    let pressed = true;
    const stop = (event: Event) => {
      if (
        event.type.startsWith('pointer') &&
        'pointerId' in event &&
        event.pointerId !== start.pointerId
      )
        return;
      if (event.type === 'pointermove' && !pressed) return;
      if (event.type === 'pointerup' || event.type === 'pointercancel')
        pressed = false;
      if (
        event instanceof MouseEvent &&
        event.detail === 0 &&
        event.type === 'click'
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const reset = () => releasePress?.();
    for (const type of types) doc.addEventListener(type, stop, true);
    doc.addEventListener('pointerdown', reset, true);
    releasePress = () => {
      for (const type of types) doc.removeEventListener(type, stop, true);
      doc.removeEventListener('pointerdown', reset, true);
      releasePress = undefined;
    };
  }

  return {
    register(entry: OverlayInteraction) {
      entries.set(entry.id, entry);
      return () => {
        entries.delete(entry.id);
      };
    },
    settleFocus(id: string): void {
      const family = [...entries.values()].filter(
        (entry) => entry.id === id || isDescendant(entry, id),
      );
      for (const entry of family) settleOverlayFocus(entry.surface);
    },
    allowsOutsidePress(id: string): boolean {
      return ![...entries.values()].some(
        (entry) =>
          entry.canvasPassthrough &&
          (entry.id === id || isDescendant(entry, id)),
      );
    },
    dismissCanvasPress(event: PointerEvent): boolean {
      const target = event.target;
      if (!(target instanceof Node)) return false;
      const active = [...entries.values()];
      if (
        active.some(
          (entry) =>
            entry.surface?.contains(target) || entry.trigger?.contains(target),
        )
      )
        return false;
      const closing = active.filter((entry) => {
        const allowed =
          typeof entry.canvasPress === 'function'
            ? entry.canvasPress(event)
            : entry.canvasPress;
        return (
          allowed &&
          !active.some(
            (child) =>
              child.canvasPassthrough &&
              (child.id === entry.id || isDescendant(child, entry.id)),
          )
        );
      });
      if (closing.length === 0) return false;
      // Snapshot before closing: callbacks may synchronously unmount children.
      closing.sort((a, b) =>
        isDescendant(a, b.id) ? -1 : isDescendant(b, a.id) ? 1 : 0,
      );
      event.preventDefault();
      event.stopPropagation();
      consumePress(event);
      for (const entry of closing) entry.dismiss(event);
      return true;
    },
    dispose() {
      releasePress?.();
      entries.clear();
    },
  };
}

export type OverlayInteractions = ReturnType<typeof createOverlayInteractions>;
