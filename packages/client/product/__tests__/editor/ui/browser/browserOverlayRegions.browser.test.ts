import { afterEach, expect, it } from 'vitest';
import { browserOverlayRegions } from '@/features/editor/ui/editor/components/browserOverlayRegions';

afterEach(() => document.body.replaceChildren());

it('transmits both canvas shadows to the native browser using the current theme colors', () => {
  const surface = document.createElement('div');
  const pip = document.createElement('div');
  pip.dataset.canvasPip = '';
  pip.style.cssText =
    'position:fixed;left:200px;top:100px;width:300px;height:200px;border-radius:12px;pointer-events:auto;--app-work-surface-shadow-tight:rgba(0,0,0,0.05);--app-work-surface-shadow-ambient:rgba(0,0,0,0.045)';
  document.body.append(surface, pip);
  const [region] = browserOverlayRegions(
    surface,
    new DOMRect(0, 0, 1000, 800),
    () => {},
  );
  expect(region).toMatchObject({
    kind: 'cutout',
    interactive: true,
    x: 200,
    y: 100,
    width: 300,
    height: 200,
    radius: 12,
  });
  expect(region?.shadows?.map((shadow) => shadow.blur)).toEqual([2, 16]);
  expect(region?.shadows?.[0]?.color[3]).toBeCloseTo(0.05, 2);
  expect(region?.shadows?.[1]?.color[3]).toBeCloseTo(0.045, 2);
});
