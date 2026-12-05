import { useCallback } from 'react';
import { getClientHost } from '@/platform';
import { useCodeModeOwner } from './CodeModeContext';
import type { CodeModePresentation } from './codeModePresentation';

/** The Metal canvas is below the app webview: opaque chrome must leave its PiP opening clear. */
export function usePipCutoutRef() {
  const owner = useCodeModeOwner();
  return useCallback(
    (element: HTMLElement | null) => {
      if (!element || !owner || getClientHost().renderer.kind !== 'native')
        return;
      return connectPipCutout(element, owner);
    },
    [owner],
  );
}

/** Keep opaque DOM chrome clear of the live Metal opening, including its journey. */
export function connectPipCutout(
  element: HTMLElement,
  owner: CodeModePresentation,
) {
  let bounds = element.getBoundingClientRect();
  const publish = () => {
    if (
      owner.getMode() !== 'code' ||
      (owner.getMainScreen() === 'canvas' && !owner.isSwitching()) ||
      owner.isCanvasTucked()
    ) {
      element.style.clipPath = '';
      return;
    }
    const rect = owner.getCanvasRect();
    const x = rect.x - bounds.x,
      y = rect.y - bounds.y;
    const right = x + rect.width,
      bottom = y + rect.height;
    const radius = Math.min(12, rect.width / 2, rect.height / 2);
    // Two closed paths with even-odd fill leave one rounded transparent hole.
    element.style.clipPath = `path(evenodd, "M0 0H${bounds.width}V${bounds.height}H0Z M${x + radius} ${y}H${right - radius}Q${right} ${y} ${right} ${y + radius}V${bottom - radius}Q${right} ${bottom} ${right - radius} ${bottom}H${x + radius}Q${x} ${bottom} ${x} ${bottom - radius}V${y + radius}Q${x} ${y} ${x + radius} ${y}Z")`;
  };
  const measure = () => {
    bounds = element.getBoundingClientRect();
    publish();
  };
  const observer = new ResizeObserver(measure);
  observer.observe(element);
  const stop = owner.subscribe(publish);
  window.addEventListener('resize', measure);
  publish();
  return () => {
    stop();
    observer.disconnect();
    window.removeEventListener('resize', measure);
    element.style.clipPath = '';
  };
}
