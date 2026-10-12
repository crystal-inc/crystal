import { describe, expect, it } from 'vitest';
import { titlebarSurfaceLayers } from '@/features/editor/templates/primary/TitlebarSurface';

const EXTENSION = {
  frameWidth: 900,
  frameHeight: 600,
  left: 200,
  width: 118,
  height: 36,
  shoulderRadius: 10,
  topRadius: 10,
};

describe('titlebar surface layers', () => {
  it('is one solid layer while no tab is connected', () => {
    expect(titlebarSurfaceLayers(null)).toEqual({
      backgroundImage:
        'linear-gradient(var(--app-surface-bg), var(--app-surface-bg))',
    });
  });

  it('cuts the whole tab silhouette and its shoulders out of the titlebar', () => {
    const style = titlebarSurfaceLayers(EXTENSION);
    const positions = String(style.backgroundPosition).split(', ');
    const sizes = String(style.backgroundSize).split(', ');
    const images = String(style.backgroundImage);

    // Two rounded tab corners, two shoulder notches, and five solid pieces
    // paint everything around the cutout without painting the cutout itself.
    expect(positions).toHaveLength(9);
    expect(sizes).toHaveLength(9);

    // The tab starts 6px below the top of the 42px bar. Its top corners keep
    // the bar outside the radius and leave the rounded tab interior open.
    expect(images).toContain('circle at bottom right');
    expect(images).toContain('circle at bottom left');
    expect(positions[0]).toBe('200px 6px');
    expect(positions[1]).toBe('308px 6px');
    expect(sizes[0]).toBe('10px 10px');
    expect(sizes[1]).toBe('10px 10px');

    // The shoulder notches sit in the bottom 10px and leave the canvas open
    // outside their radii, forming the concave joins on both sides.
    expect(images).toContain('circle at top left');
    expect(images).toContain('circle at top right');
    expect(positions[2]).toBe('190px 32px');
    expect(positions[3]).toBe('318px 32px');
    expect(sizes[2]).toBe('10px 10px');
    expect(sizes[3]).toBe('10px 10px');

    // The outer columns, vertical flanks, and top cap stop exactly at the
    // silhouette. Nothing paints the tab interior below y=6.
    expect(positions.slice(4)).toEqual([
      '0 0',
      '328px 0',
      '190px 6px',
      '318px 6px',
      '190px 0',
    ]);
    expect(sizes.slice(4)).toEqual([
      '190px 100%',
      '100% 100%',
      '10px 26px',
      '10px 26px',
      '138px 6px',
    ]);

    expect(images).not.toContain('linear-gradient(to bottom');
  });

  it('translates frame-local tab geometry into the full titlebar coordinate space', () => {
    const style = titlebarSurfaceLayers(EXTENSION, 416);
    const positions = String(style.backgroundPosition).split(', ');
    const sizes = String(style.backgroundSize).split(', ');

    expect(positions).toEqual([
      '616px 6px',
      '724px 6px',
      '606px 32px',
      '734px 32px',
      '0 0',
      '744px 0',
      '606px 6px',
      '734px 6px',
      '606px 0',
    ]);
    expect(sizes[4]).toBe('606px 100%');
    expect(sizes[8]).toBe('138px 6px');
  });
});

describe('titlebar surface layers with a filled silhouette', () => {
  const EXT = {
    frameWidth: 900,
    frameHeight: 600,
    left: 200,
    width: 118,
    height: 36,
    shoulderRadius: 10,
    topRadius: 10,
  };

  it('adds exactly one bottom layer spanning the opening, so only the silhouette shows the fill', () => {
    const plain = titlebarSurfaceLayers(EXT, 0);
    const filled = titlebarSurfaceLayers(EXT, 0, 'var(--app-control-bg)');

    expect(filled.backgroundImage).toBe(
      `${plain.backgroundImage}, linear-gradient(var(--app-control-bg), var(--app-control-bg))`,
    );
    // Opening: shoulder to shoulder, from the tab's top to the bar's bottom.
    expect(filled.backgroundPosition).toBe(
      `${plain.backgroundPosition}, 190px 6px`,
    );
    expect(filled.backgroundSize).toBe(`${plain.backgroundSize}, 138px 36px`);
  });

  it('stays one solid layer while no tab is connected', () => {
    expect(titlebarSurfaceLayers(null, 0, 'var(--app-control-bg)')).toEqual(
      titlebarSurfaceLayers(null),
    );
  });
});
