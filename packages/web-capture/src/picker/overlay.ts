import { CAPTURE_IGNORE_ATTRIBUTE } from '../dom-snapshot';

export interface Overlay {
  show(kind: 'hover' | 'selected', el: Element | null): void;
  /** Hide or show every outline at once without forgetting what is tracked. */
  setHidden(hidden: boolean): void;
  destroy(): void;
}

/** Outlines live in a closed shadow root on a capture-ignored host, fixed over the viewport. */
export function createOverlay(): Overlay {
  const host = document.createElement('div');
  host.setAttribute(CAPTURE_IGNORE_ATTRIBUTE, '');
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  const boxes = {
    hover: box('2px solid rgba(59,130,246,.9)', 'rgba(59,130,246,.08)'),
    selected: box('2px solid rgba(59,130,246,1)', 'rgba(59,130,246,.14)'),
  };
  const label = document.createElement('div');
  label.style.cssText =
    'position:absolute;font:500 11px system-ui;color:#fff;background:rgba(59,130,246,1);padding:2px 6px;border-radius:4px;white-space:nowrap';
  root.append(boxes.hover, boxes.selected, label);
  document.documentElement.append(host);
  const tracked: Record<'hover' | 'selected', Element | null> = { hover: null, selected: null };
  const place = () => {
    for (const kind of ['hover', 'selected'] as const) {
      const el = tracked[kind];
      const b = boxes[kind];
      if (!el || !el.isConnected) {
        b.style.display = 'none';
        continue;
      }
      const r = el.getBoundingClientRect();
      Object.assign(b.style, {
        display: 'block',
        left: `${r.x}px`,
        top: `${r.y}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    }
    const focus = tracked.hover ?? tracked.selected;
    if (!focus || !focus.isConnected) {
      label.style.display = 'none';
      return;
    }
    const r = focus.getBoundingClientRect();
    label.textContent = `${focus.tagName.toLowerCase()} · ${Math.round(r.width)}×${Math.round(r.height)}`;
    Object.assign(label.style, {
      display: 'block',
      left: `${r.x}px`,
      top: `${Math.max(0, r.y - 20)}px`,
    });
  };
  addEventListener('scroll', place, true);
  addEventListener('resize', place);
  return {
    show(kind, el) {
      tracked[kind] = el;
      place();
    },
    setHidden(hidden) {
      host.style.visibility = hidden ? 'hidden' : '';
    },
    destroy() {
      removeEventListener('scroll', place, true);
      removeEventListener('resize', place);
      host.remove();
    },
  };
}

function box(border: string, background: string): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText = `position:absolute;display:none;box-sizing:border-box;border:${border};background:${background};border-radius:2px`;
  return el;
}
