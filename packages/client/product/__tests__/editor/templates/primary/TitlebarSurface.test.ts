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

  it('opens for the tab AND its shoulders, and closes the notches back up', () => {
    const style = titlebarSurfaceLayers(EXTENSION);
    const positions = String(style.backgroundPosition).split(', ');
    const sizes = String(style.backgroundSize).split(', ');
    const images = String(style.backgroundImage);

    // Two notches, two solid columns, one opening column.
    expect(positions).toHaveLength(5);
    expect(sizes).toHaveLength(5);

    // The notches sit in the bottom 10px of the bar (42 tall), one on each
    // flank of the tab, and paint the bar's colour INSIDE the radius — that
    // concave corner belongs to the bar, not to the canvas.
    expect(images).toContain('circle at top left');
    expect(images).toContain('circle at top right');
    expect(positions[0]).toBe('190px 32px');
    expect(positions[1]).toBe('318px 32px');
    expect(sizes[0]).toBe('10px 10px');
    expect(sizes[1]).toBe('10px 10px');

    // The solid columns stop a shoulder short of the tab on the leading side
    // and start a shoulder past it on the trailing side, so the fillets fall
    // inside the opening rather than outside it.
    expect(positions[2]).toBe('0 0');
    expect(sizes[2]).toBe('190px 100%');
    expect(positions[3]).toBe('328px 0');
    expect(sizes[3]).toBe('100% 100%');

    // The opening spans the whole silhouette and gives way over the last 10px.
    expect(positions[4]).toBe('190px 0');
    expect(sizes[4]).toBe('138px 100%');
    expect(images).toContain(
      'linear-gradient(to bottom, var(--app-surface-bg) 32px, transparent)',
    );
  });

  it('translates frame-local tab geometry into the full titlebar coordinate space', () => {
    const style = titlebarSurfaceLayers(EXTENSION, 416);
    const positions = String(style.backgroundPosition).split(', ');
    const sizes = String(style.backgroundSize).split(', ');

    expect(positions).toEqual([
      '606px 32px',
      '734px 32px',
      '0 0',
      '744px 0',
      '606px 0',
    ]);
    expect(sizes[2]).toBe('606px 100%');
    expect(sizes[4]).toBe('138px 100%');
  });
});
