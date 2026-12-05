import { afterEach, expect, it } from 'vitest';
import { browserOverlayRegions } from '@/features/editor/ui/editor/components/browserOverlayRegions';

afterEach(() => document.body.replaceChildren());
it.each(['canvasPip', 'appPip'])(
  'cuts an overlapping %s out of the native browser without making it a modal',
  (marker) => {
    const surface = document.createElement('div');
    const pip = document.createElement('div');
    pip.dataset[marker] = '';
    pip.style.cssText =
      'position:absolute;left:500px;top:300px;width:300px;height:200px;border-radius:12px;pointer-events:auto';
    pip.getBoundingClientRect = () => new DOMRect(500, 300, 300, 200);
    document.body.append(surface, pip);
    const regions = browserOverlayRegions(
      surface,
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
  },
);

it.each(['canvasPip', 'appPip'])(
  'keeps a native browser inside %s painted while routing input to the swap surface',
  (marker) => {
    const surface = document.createElement('div');
    const pip = document.createElement('div');
    pip.dataset[marker] = '';
    pip.style.cssText =
      'position:absolute;width:300px;height:200px;border-radius:12px;pointer-events:auto';
    pip.getBoundingClientRect = () => new DOMRect(500, 300, 300, 200);
    pip.append(surface);
    document.body.append(pip);
    expect(
      browserOverlayRegions(surface, new DOMRect(500, 300, 300, 200), () => {}),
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
  },
);

it('gives the restore handle priority over a native browser', () => {
  const surface = document.createElement('div');
  const handle = document.createElement('button');
  handle.dataset.pipRestoreHandle = '';
  handle.getBoundingClientRect = () => new DOMRect(776, 300, 24, 44);
  document.body.append(surface, handle);
  expect(
    browserOverlayRegions(surface, new DOMRect(400, 60, 400, 720), () => {}),
  ).toMatchObject([
    {
      kind: 'cutout',
      interactive: true,
      x: 776,
      y: 300,
      width: 24,
      height: 44,
    },
  ]);
});
