/**
 * The gesture the person at this Crystal is making, as canvas sync needs to see
 * it.
 *
 * ## Why this file has to exist at all
 *
 * A drag in Crystal does not touch the document. The pointer moves, the element
 * follows on screen, and nothing is written until the pointer comes up — the
 * preview lives in presence, outside the Y.Doc, deliberately, because writing
 * sixty times a second into a collaborative document with a history is not a
 * price a canvas can pay.
 *
 * That is right for the editor and it is exactly what leaves canvas sync with
 * nothing to say. A port that watched only the document would hear silence for
 * the length of a drag and then one change, which is the "jump instead of
 * follow" the whole feature exists to replace. So the port is handed this: the
 * one channel that speaks while a hand is moving.
 *
 * ## Why it decodes nothing itself
 *
 * A gesture's overrides are not simply "the node's new transform". Presence
 * carries them in a hybrid encoding that differs per gesture kind — a drag puts
 * WORLD coordinates in `x`/`y` while a creation puts parent-local ones — and the
 * one function that knows the difference is `projectAuthoredEditNode` in
 * `@repo/renderer`, which is also what the canvas itself draws through. Reading
 * the overrides here would be a second decoder, free to disagree with the pixels
 * a designer is looking at, and disagreeing quietly: the far side would follow
 * the drag to somewhere subtly wrong and correct itself when the pointer came
 * up, which looks like a bug in the network rather than a bug in a formula.
 *
 * So this file resolves nothing. It captures the gesture, hands the renderer's
 * own projector back, and gets out of the way.
 *
 * ## What it deliberately does not cover
 *
 * Presence-backed gestures only — the canvas ones: drag, resize, rotate, scale,
 * corner radius, creation. A scrub in the properties panel goes through
 * `useLiveEditSession`, which previews into `LocalScene` rather than presence
 * and publishes no authored-edit projection, so it crosses when it commits
 * rather than while the number is moving. That is a smaller loss than it sounds
 * — a scrub commits per value, so the far side is at most one value behind —
 * and closing it means giving that binding a presence backend, which is a
 * decision about the editor rather than about sync.
 */

import { WorldTransformCache } from '@repo/engine/geometry';
import {
  createEffectiveTransformFrame,
  getActiveAuthoredEditProjection,
  projectAuthoredEditNode,
  subscribeActiveAuthoredEditProjection,
} from '@repo/renderer';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import type { LiveGestureSource } from './workspaceDocumentPort';

/**
 * The local canvas gesture, as a {@link LiveGestureSource}.
 *
 * A function rather than a constant so that a port built for a test can be built
 * without one, and so the module reads the provider when it is asked rather than
 * when it is loaded.
 */
export function authoredEditGesture(): LiveGestureSource {
  return {
    capture() {
      const gesture = getActiveAuthoredEditProjection(presenceProvider);
      if (gesture === null) return null;
      // Both captured ONCE per pass, and that is the point of capturing at all:
      // the frame is the gesture as it stands at this instant, and the cache is
      // the committed ancestor transforms every node in the pass composes
      // through. A frame taken per node would report a page half from one moment
      // of a drag and half from the next.
      const frame = createEffectiveTransformFrame(gesture);
      const worldTransforms = new WorldTransformCache();
      return (graph, node) => projectAuthoredEditNode(graph, worldTransforms, node, gesture, frame);
    },
    subscribe(listener) {
      return subscribeActiveAuthoredEditProjection(presenceProvider, listener);
    },
  };
}
