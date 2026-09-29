import type { Harness } from '../../../harness/index.ts';
import { createHarness } from '../../../harness/index.ts';

async function prepare(harness: Harness): Promise<void> {
  await harness.app.prepareScenario('contour-edit');
  await harness.editor.setPanels('open');
}

describe('authored contour editing', () => {
  const harness = createHarness();

  it('enters from the canvas and shares the panel edit with undo', async () => {
    await prepare(harness);
    await (await harness.editor.node('Editable Contour')).doubleClick();
    await (await harness.editor.property('Add fill')).click();
    await harness.input.keyboard.press('Meta+z');
    await (await harness.editor.property('Open path')).click();
    await (await harness.editor.property('Close path')).click();
    await harness.input.keyboard.press('Meta+z');
    await (await harness.editor.property('Close path')).click();
    await (await harness.editor.property('Open path')).click();
  });
});
