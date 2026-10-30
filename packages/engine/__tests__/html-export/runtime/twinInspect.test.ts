// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installTwinInspect,
  linearPart,
  occurrenceQuad,
} from '../../../src/html-export/runtime/twinInspect';
import type { TwinToHostMessage } from '../../../src/html-export/twin/bridgeMessages';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

/** Give an element the layout jsdom does not compute. */
function layout(
  el: Element,
  rect: { left: number; top: number; width: number; height: number },
  offset = { width: rect.width, height: rect.height },
): void {
  el.getBoundingClientRect = () =>
    ({
      ...rect,
      x: rect.left,
      y: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      toJSON: () => rect,
    }) as DOMRect;
  Object.defineProperty(el, 'offsetWidth', {
    configurable: true,
    value: offset.width,
  });
  Object.defineProperty(el, 'offsetHeight', {
    configurable: true,
    value: offset.height,
  });
}

let uninstall: (() => void) | null = null;
afterEach(() => {
  uninstall?.();
  uninstall = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function setup() {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(MAC);
  document.body.innerHTML =
    '<div class="crystal-node" id="frame" data-crystal-id="frame" data-crystal-key="frame"><div class="crystal-body"><div class="crystal-children">' +
    '<div class="crystal-node" id="card" data-crystal-id="src-7" data-crystal-key=\'["inst",3]\'><div class="crystal-body"><span id="leaf">Buy</span></div></div>' +
    '</div></div></div>';
  const frame = document.getElementById('frame')!;
  const card = document.getElementById('card')!;
  const leaf = document.getElementById('leaf')!;
  layout(frame, { left: 0, top: 0, width: 400, height: 300 });
  layout(frame.firstElementChild!, {
    left: 0,
    top: 0,
    width: 400,
    height: 300,
  });
  layout(card, { left: 20, top: 30, width: 100, height: 40 });
  // A behavior's hover lift: the card's body is painted 15 px above its box.
  layout(card.firstElementChild!, {
    left: 20,
    top: 15,
    width: 100,
    height: 40,
  });
  const posted: TwinToHostMessage[] = [];
  const frames: (() => void)[] = [];
  uninstall = installTwinInspect(window, (m) => posted.push(m), {
    schedule: (run) => {
      frames.push(run);
      return () => {
        const at = frames.indexOf(run);
        if (at >= 0) frames.splice(at, 1);
      };
    },
  });
  const flush = () => {
    const due = frames.splice(0);
    for (const run of due) run();
  };
  const host = (data: unknown) =>
    window.dispatchEvent(new MessageEvent('message', { data, source: window }));
  const move = (target: Element, init: MouseEventInit = {}) =>
    target.dispatchEvent(
      new MouseEvent('pointermove', {
        bubbles: true,
        clientX: 50,
        clientY: 50,
        ...init,
      }),
    );
  return { posted, frames, flush, host, move, leaf, card };
}

const geometry = (posted: TwinToHostMessage[]) =>
  posted.filter((m) => m.type === 'crystal:inspect-geometry');

describe('installTwinInspect', () => {
  it('reports the select modifier as it changes, and releases it on blur', () => {
    const { posted, move, leaf } = setup();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Meta', metaKey: true }),
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', metaKey: true }),
    );
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta' }));
    move(leaf, { metaKey: true });
    window.dispatchEvent(new Event('blur'));
    // Ctrl is not the select modifier on a Mac.
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }),
    );
    expect(posted).toEqual([
      { type: 'crystal:modifier', primary: true },
      { type: 'crystal:modifier', primary: false },
      { type: 'crystal:modifier', primary: true },
      { type: 'crystal:modifier', primary: false },
    ]);
  });

  it('omits retained inactive variant geometry from the selection', () => {
    const { posted, card, host, flush } = setup();
    card.setAttribute('data-crystal-variant-id', 'inactive');
    card.hidden = true;
    host({ type: 'crystal:inspect', on: true, keys: ['["inst",3]'] });
    flush();
    expect(geometry(posted).at(-1)).toMatchObject({ selection: [] });
  });

  it('measures nothing while inspect is off', () => {
    const { posted, frames, move, leaf } = setup();
    move(leaf);
    expect(frames).toHaveLength(0);
    expect(geometry(posted)).toEqual([]);
  });

  it('on: posts the nearest occurrence under the pointer, once per frame and only on change', () => {
    const { posted, flush, host, move, leaf } = setup();
    host({ type: 'crystal:inspect', on: true, keys: [] });
    move(leaf);
    move(leaf, { clientX: 51 });
    flush();
    expect(geometry(posted)).toEqual([
      {
        type: 'crystal:inspect-geometry',
        hover: {
          key: '["inst",3]',
          nodeId: 'src-7',
          // The painted body, lift included — not the node's own box.
          quad: [20, 15, 120, 15, 120, 55, 20, 55],
        },
        selection: [],
      },
    ]);
    flush();
    flush();
    expect(geometry(posted)).toHaveLength(1);
  });

  it('answers the geometry of every occurrence the host asked for', () => {
    const { posted, flush, host } = setup();
    host({ type: 'crystal:inspect', on: true, keys: ['frame', 'gone'] });
    flush();
    expect(geometry(posted)).toEqual([
      {
        type: 'crystal:inspect-geometry',
        hover: null,
        selection: [
          {
            key: 'frame',
            nodeId: 'frame',
            quad: [0, 0, 400, 0, 400, 300, 0, 300],
          },
        ],
      },
    ]);
  });

  it('shows the arrow cursor while on, and stops measuring when off', () => {
    const { posted, frames, flush, host, move, leaf } = setup();
    host({ type: 'crystal:inspect', on: true, keys: [] });
    expect(
      document.querySelector('style[data-crystal-inspect]')?.textContent,
    ).toContain('cursor:default');
    host({ type: 'crystal:inspect', on: false, keys: [] });
    expect(document.querySelector('style[data-crystal-inspect]')).toBeNull();
    expect(frames).toHaveLength(0);
    move(leaf);
    flush();
    expect(geometry(posted)).toEqual([]);
  });

  it('ignores inspect requests from anywhere but the parent window', () => {
    const { frames } = setup();
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'crystal:inspect', on: true, keys: [] },
      }),
    );
    expect(frames).toHaveLength(0);
  });
});

describe('occurrenceQuad', () => {
  it('turns a box by the composed transforms of it and its ancestors', () => {
    document.body.innerHTML = '<div id="outer"><div id="box"></div></div>';
    const box = document.getElementById('box')!;
    // 100 × 50 turned 90°: its bounding rect is 50 × 100.
    layout(
      box,
      { left: 10, top: 20, width: 50, height: 100 },
      { width: 100, height: 50 },
    );
    const transforms = new Map<Element, string>([
      [document.getElementById('outer')!, 'matrix(0, 1, -1, 0, 0, 0)'],
    ]);
    const quad = occurrenceQuad(box, (el) => ({
      transform: transforms.get(el) ?? 'none',
    }));
    expect(quad).toEqual([60, 20, 60, 120, 10, 120, 10, 20]);
  });

  it('is null for an element that draws nothing', () => {
    document.body.innerHTML = '<div id="box"></div>';
    const box = document.getElementById('box')!;
    layout(box, { left: 0, top: 0, width: 0, height: 0 });
    expect(occurrenceQuad(box, () => ({ transform: 'none' }))).toBeNull();
  });

  it('reads the 2D part of matrix and matrix3d, anything else as identity', () => {
    expect(linearPart('matrix(1, 2, 3, 4, 5, 6)')).toEqual([1, 2, 3, 4]);
    expect(
      linearPart('matrix3d(1, 2, 0, 0, 3, 4, 0, 0, 0, 0, 1, 0, 9, 9, 0, 1)'),
    ).toEqual([1, 2, 3, 4]);
    expect(linearPart('none')).toEqual([1, 0, 0, 1]);
    expect(linearPart('rotate(30deg)')).toEqual([1, 0, 0, 1]);
  });
});
