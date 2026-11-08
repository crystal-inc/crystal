import { describe, expect, it } from 'vitest';
import { tabStripLayout } from '@/features/editor/templates/primary/page-tabs/tabStripLayout';

const crowded = {
  available: 1200,
  windowWidth: 1440,
  pageTabs: 10_000,
  spaceTabs: 1600,
  onePage: 146,
  oneSpace: 162,
  pageAction: { icon: 30, full: 80 },
  spaceAction: { icon: 30, full: 110 },
};

describe('titlebar tab allocation', () => {
  it('shares a crowded strip two-thirds to Pages and one-third to Spaces', () => {
    const layout = tabStripLayout(crowded);
    expect(layout.pages).toBe(800);
    expect(layout.spaces).toBe(400);
  });

  it('gives unused Page room to Spaces', () => {
    const layout = tabStripLayout({ ...crowded, pageTabs: 146 });
    expect(layout.pages).toBe(226);
    expect(layout.spaces).toBe(974);
  });

  it('gives unused Space room to Pages', () => {
    const layout = tabStripLayout({ ...crowded, spaceTabs: 162 });
    expect(layout.spaces).toBe(272);
    expect(layout.pages).toBe(928);
  });

  it('keeps one full Page when the strip narrows inside a wide window', () => {
    const layout = tabStripLayout({ ...crowded, available: 300 });
    expect(layout.pageLabel).toBe(false);
    expect(layout.spaceLabel).toBe(false);
    expect(layout.pages).toBe(176);
    expect(layout.spaces).toBe(124);
  });

  it('keeps both full cards before spending scarce room on labels', () => {
    const layout = tabStripLayout({ ...crowded, available: 400 });
    expect(layout.pageLabel).toBe(false);
    expect(layout.spaceLabel).toBe(false);
    expect(layout.pages).toBeGreaterThanOrEqual(176);
    expect(layout.spaces).toBeGreaterThanOrEqual(192);
    expect(layout.pages + layout.spaces).toBe(400);
  });

  it('prefers New page when only one label fits beside an existing Space', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 450,
      pageTabs: 146,
      spaceTabs: 162,
    });
    expect(layout.pageLabel).toBe(true);
    expect(layout.spaceLabel).toBe(false);
  });

  it('prefers Add new space when no Space is open', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 300,
      pageTabs: 146,
      spaceTabs: 0,
      oneSpace: 0,
    });
    expect(layout.pageLabel).toBe(false);
    expect(layout.spaceLabel).toBe(true);
    expect(layout.spaces).toBe(110);
    expect(layout.pages).toBe(176);
  });

  it('never shows an Add new space label that would overflow its lane', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 270,
      pageTabs: 146,
      spaceTabs: 0,
      oneSpace: 0,
    });
    expect(layout.spaceLabel).toBe(false);
    expect(layout.spaces).toBe(30);
    expect(layout.pages).toBe(176);
  });

  it('restores both labels whenever the full contents fit, even below 900px', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 500,
      pageTabs: 146,
      spaceTabs: 162,
    });
    expect(layout.pageLabel).toBe(true);
    expect(layout.spaceLabel).toBe(true);
  });

  it('leaves only the add action in an empty Space lane', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 500,
      spaceTabs: 0,
      oneSpace: 0,
    });
    expect(layout.spaces).toBe(30);
    expect(layout.pages).toBe(470);
  });

  it.each([60, 100, 200, 300, 400, 600, 900, 1200])(
    'keeps both add controls inside a %ipx budget',
    (available) => {
      const layout = tabStripLayout({ ...crowded, available });
      const pageButton = layout.pageLabel ? 80 : 30;
      const spaceButton = layout.spaceLabel ? 110 : 30;
      expect(layout.pages).toBeGreaterThanOrEqual(pageButton);
      expect(layout.spaces).toBeGreaterThanOrEqual(spaceButton);
      expect(layout.spaceMinimum).toBeLessThanOrEqual(layout.spaces);
      expect(layout.pages + layout.spaces).toBeLessThanOrEqual(available);
    },
  );
});
