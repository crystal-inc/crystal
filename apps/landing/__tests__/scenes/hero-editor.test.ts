import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOARD } from '../../scenes/hero-editor/board.mjs';
import {
  createHeroEditor,
  HERO_CAMERA,
  HERO_DURATION,
} from '../../scenes/hero-editor/hero';
import { cameraAt } from '../../scenes/kit/runtime/timeline';

/** The built page's markup, without its script (the scene is created here). */
const PAGE = readFileSync(
  join(__dirname, '../../public/scenes/hero-editor.html'),
  'utf8',
);
const BODY = PAGE.slice(
  PAGE.indexOf('<body>') + 6,
  PAGE.lastIndexOf('<script>'),
);

/** The canvas pane's width in the 1280px window. */
const CANVAS_WIDTH = 1256;
/** What the Layers card's column covers. */
const LAYERS_RIGHT = 8 + 240;

function load() {
  document.body.innerHTML = BODY;
  return createHeroEditor(document);
}

describe('hero editor scene', () => {
  it('labels its moments in order, inside the loop', () => {
    const scene = load();
    const times = Object.values(scene.labels);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(Math.max(...times, scene.still)).toBeLessThan(HERO_DURATION);
  });

  it('holds one view with both pages whole in width, clear of the Layers card', () => {
    expect(HERO_CAMERA).toHaveLength(1);
    const view = cameraAt(HERO_CAMERA, load().labels.done!);
    for (const { id, box } of BOARD) {
      const [x, , width] = box;
      const left = view.x + x * view.zoom;
      expect(left, id).toBeGreaterThan(LAYERS_RIGHT);
      expect(left, id).toBeLessThan(CANVAS_WIDTH);
      if (id !== 'desktop' && id !== 'mobile') continue;
      expect(left + width * view.zoom, id).toBeLessThan(CANVAS_WIDTH);
    }
  });

  it('lists each layer once it is made, and only then', () => {
    const scene = load();
    const shown = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          '.layers [data-layer][data-shown]',
        ),
        (row) => row.textContent,
      );
    scene.render(0);
    expect(shown()).toEqual(['Landing — Desktop']);
    scene.render(scene.labels.done!);
    expect(shown()).toHaveLength(BOARD.length);
    expect(shown()[0]).toBe('Hero — Editorial');
  });

  it('draws the same page for a moment however it was reached', () => {
    const scene = load();
    const at = scene.labels.review!;
    scene.render(at);
    const forwards = document.body.innerHTML;
    scene.render(HERO_DURATION - 1);
    scene.render(0);
    scene.render(at);
    expect(document.body.innerHTML).toBe(forwards);
  });
});
