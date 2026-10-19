import type { RGBA } from '@repo/paint';
import type { EyedropperSample } from '@repo/renderer';
import { getClientHost } from '@/platform';
import {
  getCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
} from '../engine/currentCanvasEngine';
import { subscribeCurrentDoc } from '../engine/currentDoc';
import { useSelectionStore } from '../stores/selection';
import { useSceneStore } from '../stores/scene';
import { useActivePageStore } from '../stores/activePage';

let cancelCurrentSampling: (() => void) | null = null;

/** Own one sampling session across canvas/system sampler and editor lifetimes. */
export function startColorSampling(
  onPick: (color: RGBA, sample?: EyedropperSample) => void,
  onCancel: () => void,
  mode: 'canvas' | 'screen' = 'canvas',
): () => void {
  cancelCurrentSampling?.();
  const abort = new AbortController();
  let active = true;
  let releaseSampler: (() => void) | undefined;
  const releases: (() => void)[] = [];
  const finish = () => {
    if (!active) return false;
    active = false;
    if (cancelCurrentSampling === cancel) cancelCurrentSampling = null;
    for (const release of releases) release();
    abort.abort();
    return true;
  };
  const cancel = () => {
    if (!finish()) return;
    releaseSampler?.();
    onCancel();
  };
  cancelCurrentSampling = cancel;
  const pick = (color: RGBA, sample?: EyedropperSample) => {
    if (finish()) onPick(color, sample);
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cancel();
  };
  window.addEventListener('keydown', keydown, true);
  releases.push(() => window.removeEventListener('keydown', keydown, true));
  releases.push(
    subscribeCurrentCanvasEngine(cancel),
    subscribeCurrentDoc(cancel),
  );
  releases.push(
    useSelectionStore.subscribe((next, previous) => {
      if (next.selection !== previous.selection) cancel();
    }),
  );
  releases.push(
    useActivePageStore.subscribe((next, previous) => {
      if (next.activePageId !== previous.activePageId) cancel();
    }),
  );
  releases.push(
    useSceneStore.subscribe((next, previous) => {
      if (next.graph !== previous.graph) cancel();
    }),
  );
  const sampler = mode === 'screen' ? getClientHost().colorSampler : undefined;
  if (mode === 'screen' && sampler) {
    void sampler.sample(abort.signal).then((color) => {
      if (color) pick(color);
      else cancel();
    }, cancel);
  } else {
    const port = getCurrentCanvasEngine()?.eyedropper;
    if (port) releaseSampler = port.start({ onPick: pick, onCancel: cancel });
    else cancel();
  }
  return cancel;
}

export function startScreenColorSampling(
  onPick: (color: RGBA) => void,
  onCancel: () => void,
): () => void {
  return startColorSampling(onPick, onCancel, 'screen');
}
