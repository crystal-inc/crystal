import { describe, it, expect } from 'vitest';
import { createFonts } from '../../../src/frontends/runtime/fonts';
import { makeFakeFontPort } from './_fakeSideChannels';

describe('createFonts (R5 neutral capability)', () => {
  it('load(font) forwards the (family, style) pair to the port', async () => {
    const port = makeFakeFontPort();
    const fonts = createFonts(port);

    await fonts.load({ family: 'Inter', style: 'Bold' });

    expect(port.loaded).toEqual([{ family: 'Inter', style: 'Bold' }]);
  });

  it('list() flattens the port’s per-family styles into figma-shaped { family, style } entries', async () => {
    const port = makeFakeFontPort([
      { family: 'Inter', styles: ['Regular', 'Bold'] },
      { family: 'Roboto', styles: ['Medium'] },
    ]);
    const fonts = createFonts(port);

    expect(await fonts.list()).toEqual([
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Bold' },
      { family: 'Roboto', style: 'Medium' },
    ]);
  });

  it('awaitReady() forwards to the port', async () => {
    const port = makeFakeFontPort();
    const fonts = createFonts(port);

    await fonts.awaitReady();

    expect(port.readyCalls).toBe(1);
  });
});
