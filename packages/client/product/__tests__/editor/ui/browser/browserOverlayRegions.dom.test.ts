import { afterEach, expect, it } from 'vitest';
import { browserOverlayRegions } from '@/features/editor/ui/editor/components/browserOverlayRegions';

afterEach(() => document.body.replaceChildren());
it('cuts the floating canvas out of the native browser without making it a modal', () => {
  const pip = document.createElement('div');
  pip.dataset.canvasPip = '';
  pip.style.cssText =
    'position:absolute;left:500px;top:300px;width:300px;height:200px;border-radius:12px;pointer-events:auto';
  pip.getBoundingClientRect = () => new DOMRect(500, 300, 300, 200);
  document.body.append(pip);
  const regions = browserOverlayRegions(
    new DOMRect(400, 60, 800, 720),
    () => {},
  );
  expect(regions).toEqual([
    {
      kind: 'cutout',
      interactive: true,
      x: 500,
      y: 300,
      width: 300,
      height: 200,
      radius: 12,
    },
  ]);
});

it('keeps the floating app painted while routing its input to the swap surface', () => {
  const pip = document.createElement('div');
  pip.dataset.appPip = '';
  pip.style.cssText =
    'position:absolute;width:300px;height:200px;border-radius:12px;pointer-events:auto';
  pip.getBoundingClientRect = () => new DOMRect(500, 300, 300, 200);
  document.body.append(pip);
  expect(
    browserOverlayRegions(new DOMRect(500, 300, 300, 200), () => {}),
  ).toEqual([
    {
      kind: 'backdrop',
      interactive: true,
      color: [0, 0, 0, 0],
      x: 500,
      y: 300,
      width: 300,
      height: 200,
      radius: 12,
    },
  ]);
});
