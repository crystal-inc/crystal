import { expect } from '@wdio/globals';

import { observedValue, waitUntilValue } from '../../../harness/core/wait.ts';
import { createHarness } from '../../../harness/index.ts';
import { channelDistance } from '../../../harness/editor/visual/canvasPixels.ts';

describe('native canvas presentation', () => {
  it('keeps the scene visible across document reload and fixture reset', async () => {
    const harness = createHarness();
    await harness.app.prepareScenario('auto-layout-conformance');
    const expected = await harness.editor.canvas.canvasPixel();
    expect(
      channelDistance(expected, { r: 248, g: 249, b: 251, a: 255 }),
    ).toBeGreaterThan(64);

    for (let transition = 0; transition < 2; transition++) {
      await harness.app.session.reloadCurrentSession();
      await harness.input.keyboard.press('Meta+0');
      await harness.app.prepareScenario('auto-layout-conformance');
      await waitUntilValue(
        async () => observedValue(await harness.editor.canvas.canvasPixel()),
        (pixel) => channelDistance(pixel, expected) <= 5,
        {
          description:
            'the actual window to show its rendered canvas after reload and reset',
        },
      );
    }
  });
});
