import type { AccessibleSceneNode } from '@repo/engine/accessibility';
import { page } from '@vitest/browser/context';
import { afterEach, expect, it } from 'vitest';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';

/**
 * Infrastructure smoke test for the `accessibility-browser` Vitest project.
 *
 * Its ONLY job is to prove the real-browser project works end-to-end — that a
 * `SpatialMirrorDom` mounted in a real Chromium answers the two questions jsdom
 * cannot:
 *   (a) the mirrored node is reachable by its computed ARIA role + accessible
 *       name (browser accessibility-name computation), and
 *   (b) its `getBoundingClientRect()` reflects the applied CSS transform (real
 *       layout — jsdom returns an all-zero rect).
 *
 * The full 12-case spatial corpus is authored separately; do not grow this file.
 */

const smokeRectangle = {
  id: 'smoke-rect',
  parentId: null,
  name: 'Smoke rectangle',
  role: 'img',
  hidden: false,
  disabled: false,
  selected: false,
  editing: false,
  textEditable: false,
  clipsChildren: false,
  localTransform: { x: 40, y: 60, width: 120, height: 80, rotation: 0 },
} as const satisfies AccessibleSceneNode;

let host: HTMLElement | undefined;
let mirror: SpatialMirrorDom | undefined;

afterEach(() => {
  mirror?.destroy();
  host?.remove();
  mirror = undefined;
  host = undefined;
});

it('mounts a real-browser spatial mirror reachable by role+name with real layout', async () => {
  host = document.createElement('div');
  // A positioned, fixed-size host so the mirror's `inset: 0` root + scene fill
  // it exactly — making the node's offset relative to the host deterministic.
  Object.assign(host.style, {
    position: 'relative',
    width: '800px',
    height: '600px',
  });
  document.body.append(host);

  mirror = new SpatialMirrorDom(host);
  mirror.setViewport({ x: 0, y: 0, scale: 1 });
  mirror.upsert(smokeRectangle);

  // (a) Accessibility-name reachability — resolved by the real browser, not a
  // jsdom shim. `.element()` throws unless exactly one match exists.
  const byRole = page.getByRole('treeitem', { name: 'Smoke rectangle' }).element();
  expect(byRole).toBe(mirror.getElement(smokeRectangle.id));
  expect(byRole.getAttribute('aria-roledescription')).toBe('image');

  // (b) Real layout — jsdom would report an all-zero rect here.
  const element = mirror.getElement(smokeRectangle.id);
  expect(element).toBeDefined();
  const rect = element!.getBoundingClientRect();
  const hostRect = host.getBoundingClientRect();

  expect(rect.width).toBeCloseTo(120, 1);
  expect(rect.height).toBeCloseTo(80, 1);
  expect(rect.left - hostRect.left).toBeCloseTo(40, 1);
  expect(rect.top - hostRect.top).toBeCloseTo(60, 1);
});
