// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installInputForwarding,
  isForwardedKey,
  scrollCapacity,
} from '../../../src/html-export/runtime/inputForwarding';
import type { TwinToHostMessage } from '../../../src/html-export/twin/bridgeMessages';

function withDefaults(
  event: Partial<
    Pick<
      KeyboardEvent,
      'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
    >
  >,
) {
  return {
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...event,
  };
}

/** Give an element a scroll geometry jsdom does not compute. */
function scrollGeometry(
  el: Element,
  geometry: Partial<
    Record<
      | 'scrollTop'
      | 'scrollHeight'
      | 'clientHeight'
      | 'scrollLeft'
      | 'scrollWidth'
      | 'clientWidth',
      number
    >
  >,
): void {
  for (const [name, value] of Object.entries(geometry))
    Object.defineProperty(el, name, { configurable: true, value });
}

let uninstall: (() => void) | null = null;
afterEach(() => {
  uninstall?.();
  uninstall = null;
  document.body.innerHTML = '';
});

function install(): TwinToHostMessage[] {
  const posted: TwinToHostMessage[] = [];
  uninstall = installInputForwarding(window, (m) => posted.push(m));
  return posted;
}

describe('isForwardedKey', () => {
  it.each([
    [{ key: 'Escape', code: 'Escape' }, true],
    [{ key: '=', code: 'Equal', metaKey: true }, true],
    [{ key: '-', code: 'Minus', ctrlKey: true }, true],
    [{ key: '+', code: 'NumpadAdd', ctrlKey: true }, true],
    [{ key: '0', code: 'Digit0', metaKey: true }, true],
    [{ key: '!', code: 'Digit1', shiftKey: true }, true],
    [{ key: ')', code: 'Digit0', shiftKey: true }, true],
    [{ key: '#', code: 'Digit3', shiftKey: true }, false],
    [{ key: '!', code: 'Digit1', shiftKey: true, metaKey: true }, false],
    [{ key: '=', code: 'Equal' }, false],
    [{ key: 'a', code: 'KeyA' }, false],
    [{ key: 'z', code: 'KeyZ', metaKey: true }, false],
    [{ key: 'ƒ', code: 'KeyF', altKey: true }, true],
    [{ key: 'f', code: 'KeyF', altKey: true }, true],
    [{ key: 'F', code: 'KeyF', shiftKey: true }, false],
    [{ key: 'f', code: 'KeyF' }, false],
    [{ key: 'ƒ', code: 'KeyF', altKey: true, metaKey: true }, false],
    [{ key: 'Ï', code: 'KeyF', shiftKey: true, altKey: true }, false],
  ])('isForwardedKey(%j) is %s', (event, expected) =>
    expect(isForwardedKey(withDefaults(event))).toBe(expected),
  );
});

describe('scrollCapacity', () => {
  const style = (el: Element) =>
    el.classList.contains('scroller')
      ? { overflowX: 'hidden', overflowY: 'auto' }
      : { overflowX: 'visible', overflowY: 'visible' };

  it('reports scroll capacity along the path in the delta direction', () => {
    const scroller = document.createElement('div');
    scroller.className = 'scroller';
    const inner = document.createElement('div');
    scroller.append(inner);
    scrollGeometry(scroller, {
      scrollTop: 0,
      scrollHeight: 500,
      clientHeight: 100,
    });
    expect(scrollCapacity([inner, scroller], 0, 10, style)).toEqual({
      canScrollX: false,
      canScrollY: true,
    });
    expect(scrollCapacity([inner, scroller], 0, -10, style)).toEqual({
      canScrollX: false,
      canScrollY: false,
    });
    expect(scrollCapacity([inner, scroller], 10, 0, style)).toEqual({
      canScrollX: false,
      canScrollY: false,
    });
    scrollGeometry(scroller, { scrollTop: 400 });
    expect(scrollCapacity([inner, scroller], 0, 10, style)).toEqual({
      canScrollX: false,
      canScrollY: false,
    });
    expect(scrollCapacity([inner, scroller], 0, -10, style).canScrollY).toBe(
      true,
    );
  });

  it('counts the scrolling element unless its overflow is hidden', () => {
    // jsdom has no scrolling element; stand one in for the document's root.
    const root = document.documentElement;
    Object.defineProperty(document, 'scrollingElement', {
      configurable: true,
      value: root,
    });
    scrollGeometry(root, {
      scrollTop: 0,
      scrollHeight: 2000,
      clientHeight: 600,
    });
    try {
      const visible = () => ({ overflowX: 'visible', overflowY: 'visible' });
      expect(scrollCapacity([root], 0, 5, visible).canScrollY).toBe(true);
      const hidden = () => ({ overflowX: 'hidden', overflowY: 'hidden' });
      expect(scrollCapacity([root], 0, 5, hidden).canScrollY).toBe(false);
    } finally {
      for (const name of ['scrollTop', 'scrollHeight', 'clientHeight'])
        delete (root as unknown as Record<string, unknown>)[name];
      delete (document as unknown as Record<string, unknown>).scrollingElement;
    }
  });
});

describe('installInputForwarding', () => {
  it('forwards a wheel, and prevents default only when the page cannot take it or a modifier zooms', () => {
    const posted = install();
    const target = document.createElement('div');
    document.body.append(target);
    const plain = new WheelEvent('wheel', {
      deltaY: 5,
      deltaMode: 1,
      clientX: 30,
      clientY: 40,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(plain);
    expect(posted).toEqual([
      {
        type: 'crystal:input',
        input: {
          kind: 'wheel',
          deltaX: 0,
          deltaY: 5,
          deltaMode: 1,
          clientX: 30,
          clientY: 40,
          ctrlKey: false,
          metaKey: false,
          canScrollX: false,
          canScrollY: false,
        },
      },
    ]);
    expect(plain.defaultPrevented).toBe(true);

    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    scrollGeometry(scroller, {
      scrollTop: 0,
      scrollHeight: 500,
      clientHeight: 100,
    });
    const inner = document.createElement('div');
    scroller.append(inner);
    document.body.append(scroller);
    const scrolls = new WheelEvent('wheel', {
      deltaY: 5,
      bubbles: true,
      cancelable: true,
    });
    inner.dispatchEvent(scrolls);
    expect(posted[1]).toMatchObject({
      input: { canScrollY: true, ctrlKey: false },
    });
    expect(scrolls.defaultPrevented).toBe(false);

    const zoom = new WheelEvent('wheel', {
      deltaY: 5,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    inner.dispatchEvent(zoom);
    expect(posted[2]).toMatchObject({
      input: { canScrollY: true, ctrlKey: true },
    });
    expect(zoom.defaultPrevented).toBe(true);
  });

  it('clamps non-finite and oversized wheel numbers so the host admits them', () => {
    const posted = install();
    document.body.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 5e9, clientX: 3e7, bubbles: true }),
    );
    expect(posted[0]).toMatchObject({
      input: { deltaY: 1_000_000, clientX: 1_000_000 },
    });
  });

  it('forwards Escape without preventing it and prevents the browser zoom shortcut', () => {
    const posted = install();
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      cancelable: true,
    });
    window.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
    const zoomIn = new KeyboardEvent('keydown', {
      key: '=',
      code: 'Equal',
      metaKey: true,
      cancelable: true,
    });
    window.dispatchEvent(zoomIn);
    expect(zoomIn.defaultPrevented).toBe(true);
    const typing = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      cancelable: true,
    });
    window.dispatchEvent(typing);
    expect(typing.defaultPrevented).toBe(false);
    expect(posted).toEqual([
      {
        type: 'crystal:input',
        input: {
          kind: 'key',
          key: 'Escape',
          code: 'Escape',
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
      },
      {
        type: 'crystal:input',
        input: {
          kind: 'key',
          key: '=',
          code: 'Equal',
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
      },
    ]);
  });

  it.each([
    ['an input', '<input id="field">'],
    ['a search input', '<input id="field" type="search">'],
    ['a number input', '<input id="field" type="number">'],
    ['a date input', '<input id="field" type="date">'],
    ['a textarea', '<textarea id="field"></textarea>'],
    ['a select', '<select id="field"><option>a</option></select>'],
    [
      'editable content',
      '<div contenteditable="true"><span id="field">x</span></div>',
    ],
  ])(
    'leaves typing in %s to the page, except Cmd/Ctrl zoom',
    (_label, markup) => {
      const posted = install();
      document.body.innerHTML = markup;
      const field = document.getElementById('field')!;
      const bang = new KeyboardEvent('keydown', {
        key: '!',
        code: 'Digit1',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(bang);
      const escape = new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(escape);
      expect(posted).toEqual([]);
      expect(bang.defaultPrevented).toBe(false);
      expect(escape.defaultPrevented).toBe(false);
      const zoom = new KeyboardEvent('keydown', {
        key: '=',
        code: 'Equal',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(zoom);
      expect(posted).toHaveLength(1);
      expect(zoom.defaultPrevented).toBe(true);
    },
  );

  it.each([
    ['checkbox', '<input id="field" type="checkbox">'],
    ['radio', '<input id="field" type="radio">'],
    ['range', '<input id="field" type="range">'],
    ['button', '<input id="field" type="button">'],
    ['submit', '<input id="field" type="submit">'],
    ['color', '<input id="field" type="color">'],
  ])('forwards Escape from a focused %s input', (_label, markup) => {
    const posted = install();
    document.body.innerHTML = markup;
    document.getElementById('field')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ input: { code: 'Escape' } });
  });

  it('forwards Shift+digit outside a field, and nothing mid-composition', () => {
    const posted = install();
    document.body.innerHTML =
      '<div contenteditable="false"><span id="plain">x</span></div>';
    document
      .getElementById('plain')!
      .dispatchEvent(
        new KeyboardEvent('keydown', {
          key: '!',
          code: 'Digit1',
          shiftKey: true,
          bubbles: true,
        }),
      );
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        isComposing: true,
      }),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ input: { code: 'Digit1' } });
  });

  it('posts only the dominant wheel axis', () => {
    const posted = install();
    document.body.dispatchEvent(
      new WheelEvent('wheel', { deltaX: 2, deltaY: 9, bubbles: true }),
    );
    document.body.dispatchEvent(
      new WheelEvent('wheel', { deltaX: -9, deltaY: 2, bubbles: true }),
    );
    expect(posted[0]).toMatchObject({ input: { deltaX: 0, deltaY: 9 } });
    expect(posted[1]).toMatchObject({ input: { deltaX: -9, deltaY: 0 } });
  });

  it('turns a WebKit pinch into a prevented ctrl-wheel', () => {
    const posted = install();
    const start = Object.assign(
      new Event('gesturestart', { cancelable: true }),
      { scale: 1 },
    );
    window.dispatchEvent(start);
    const change = Object.assign(
      new Event('gesturechange', { cancelable: true }),
      {
        scale: 2,
        clientX: 10,
        clientY: 20,
      },
    );
    window.dispatchEvent(change);
    expect(start.defaultPrevented).toBe(true);
    expect(change.defaultPrevented).toBe(true);
    expect(posted).toEqual([
      {
        type: 'crystal:input',
        input: {
          kind: 'wheel',
          deltaX: 0,
          deltaY: -50,
          deltaMode: 0,
          clientX: 10,
          clientY: 20,
          ctrlKey: true,
          metaKey: false,
          canScrollX: false,
          canScrollY: false,
        },
      },
    ]);
  });

  it('stops forwarding once uninstalled', () => {
    const posted = install();
    uninstall!();
    uninstall = null;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    document.body.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 1, bubbles: true }),
    );
    expect(posted).toEqual([]);
  });
});

describe('Alt+F from the twin', () => {
  it('posts the Focus toggle outside a field, and keeps it in a text field', () => {
    const posted = install();
    // Option+F on macOS reports the symbol it types, not the letter.
    const altF = () =>
      new KeyboardEvent('keydown', {
        key: 'ƒ',
        code: 'KeyF',
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
    window.dispatchEvent(altF());
    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(altF());
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    document.body.append(checkbox);
    checkbox.dispatchEvent(altF());
    const altKey = {
      type: 'crystal:input',
      input: {
        kind: 'key',
        key: 'ƒ',
        code: 'KeyF',
        metaKey: false,
        ctrlKey: false,
        altKey: true,
        shiftKey: false,
      },
    };
    // Window, then the checkbox — never the text field.
    expect(posted).toEqual([altKey, altKey]);
  });

  it('no longer forwards Shift+F', () => {
    const posted = install();
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'F',
        code: 'KeyF',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(posted).toEqual([]);
  });
});

describe('panning from the twin', () => {
  const space = (type: 'keydown' | 'keyup', init: KeyboardEventInit = {}) =>
    new KeyboardEvent(type, {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
      ...init,
    });

  it('reports Space held and released once, and keeps the page from scrolling', () => {
    const posted = install();
    const down = space('keydown');
    document.body.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    const repeat = space('keydown', { repeat: true });
    document.body.dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    document.body.dispatchEvent(space('keyup'));
    expect(posted).toEqual([
      { type: 'crystal:pan-hold', held: true },
      { type: 'crystal:pan-hold', held: false },
    ]);
  });

  it('leaves Space to a text field, a button and a contenteditable', () => {
    const posted = install();
    const input = document.createElement('input');
    const button = document.createElement('button');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', '');
    document.body.append(input, button, editable);
    for (const target of [input, button, editable]) {
      const down = space('keydown');
      target.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(false);
      target.dispatchEvent(space('keyup'));
    }
    const chord = space('keydown', { metaKey: true });
    document.body.dispatchEvent(chord);
    expect(chord.defaultPrevented).toBe(false);
    expect(posted).toEqual([]);
  });

  it('releases a held Space when the twin loses focus or is uninstalled', () => {
    const posted = install();
    document.body.dispatchEvent(space('keydown'));
    window.dispatchEvent(new Event('blur'));
    document.body.dispatchEvent(space('keydown'));
    uninstall!();
    uninstall = null;
    expect(posted).toEqual([
      { type: 'crystal:pan-hold', held: true },
      { type: 'crystal:pan-hold', held: false },
      { type: 'crystal:pan-hold', held: true },
      { type: 'crystal:pan-hold', held: false },
    ]);
  });

  it('turns a middle-button drag into screen-px pan steps the page never sees', () => {
    const posted = install();
    const seen: string[] = [];
    const target = document.createElement('div');
    document.body.append(target);
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'auxclick'])
      target.addEventListener(type, () => seen.push(type));
    const pointer = (type: string, init: PointerEventInit) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 3,
        ...init,
      });
    const down = pointer('pointerdown', { button: 1, screenX: 100, screenY: 50 });
    target.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(document.documentElement.style.cursor).toBe('grabbing');
    target.dispatchEvent(
      new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true }),
    );
    target.dispatchEvent(pointer('pointermove', { screenX: 112, screenY: 45 }));
    target.dispatchEvent(pointer('pointermove', { screenX: 112, screenY: 45 }));
    target.dispatchEvent(pointer('pointermove', { pointerId: 9, screenX: 500 }));
    target.dispatchEvent(pointer('pointerup', { button: 1, screenX: 112, screenY: 45 }));
    target.dispatchEvent(
      new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }),
    );
    target.dispatchEvent(pointer('pointermove', { screenX: 200, screenY: 45 }));
    expect(posted).toEqual([{ type: 'crystal:pan', dx: 12, dy: -5 }]);
    expect(document.documentElement.style.cursor).toBe('');
    // Only the other pointer's move and the move after release reach the page.
    expect(seen).toEqual(['pointermove', 'pointermove']);
  });
});

describe('deep select from the twin', () => {
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15';
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
  const CLICK = [
    'pointerdown',
    'mousedown',
    'pointerup',
    'mouseup',
    'click',
  ] as const;

  afterEach(() => vi.restoreAllMocks());

  function page(userAgent: string): {
    posted: TwinToHostMessage[];
    seen: string[];
    leaf: HTMLElement;
    link: HTMLAnchorElement;
  } {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    document.body.innerHTML =
      '<div class="crystal-node" data-crystal-id="frame" data-crystal-key="frame"><div class="crystal-body"><div class="crystal-children">' +
      '<div class="crystal-node" data-crystal-id="src-7" data-crystal-key=\'["inst",3]\'><div class="crystal-body"><span id="leaf">Buy</span><a id="link" href="https://example.com">go</a></div></div>' +
      '</div></div></div>';
    const posted = install();
    // Page script: a behavior's listener on the element and on the window.
    const seen: string[] = [];
    const leaf = document.getElementById('leaf')!;
    const link = document.getElementById('link') as HTMLAnchorElement;
    for (const type of CLICK) {
      leaf.addEventListener(type, () => seen.push(`el:${type}`));
      link.addEventListener(type, () => seen.push(`link:${type}`));
      window.addEventListener(type, () => seen.push(`win:${type}`), true);
    }
    return { posted, seen, leaf, link };
  }

  function click(
    target: Element,
    init: MouseEventInit,
  ): Record<(typeof CLICK)[number], boolean> {
    const prevented = {} as Record<(typeof CLICK)[number], boolean>;
    for (const type of CLICK) {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        ...init,
      });
      target.dispatchEvent(event);
      prevented[type] = event.defaultPrevented;
    }
    return prevented;
  }

  it('swallows a Cmd-click on a Mac and posts the nearest occurrence', () => {
    const { posted, seen, leaf } = page(MAC);
    const prevented = click(leaf, { metaKey: true });
    expect(seen).toEqual([]);
    expect(Object.values(prevented).every(Boolean)).toBe(true);
    expect(posted).toEqual([
      { type: 'crystal:select', key: '["inst",3]', nodeId: 'src-7' },
    ]);
  });

  it('keeps a Cmd-click on a link from following it', () => {
    const { posted, seen, link } = page(MAC);
    const prevented = click(link, { metaKey: true });
    expect(seen).toEqual([]);
    expect(prevented.click).toBe(true);
    expect(posted).toHaveLength(1);
  });

  it('reads the modifier as the canvas does: Ctrl off Apple, not Ctrl on a Mac', () => {
    const windows = page(WINDOWS);
    click(windows.leaf, { ctrlKey: true });
    expect(windows.seen).toEqual([]);
    expect(windows.posted).toEqual([
      { type: 'crystal:select', key: '["inst",3]', nodeId: 'src-7' },
    ]);
    uninstall!();
    uninstall = null;

    const mac = page(MAC);
    click(mac.leaf, { ctrlKey: true });
    expect(mac.posted).toEqual([]);
    expect(mac.seen).toContain('el:click');
  });

  it('lets a plain click reach the page and posts nothing', () => {
    const { posted, seen, leaf } = page(MAC);
    const prevented = click(leaf, {});
    expect(posted).toEqual([]);
    expect(seen).toEqual([
      'win:pointerdown',
      'el:pointerdown',
      'win:mousedown',
      'el:mousedown',
      'win:pointerup',
      'el:pointerup',
      'win:mouseup',
      'el:mouseup',
      'win:click',
      'el:click',
    ]);
    expect(Object.values(prevented).some(Boolean)).toBe(false);
  });

  it('posts once per click, only for the primary button, and nothing outside an occurrence', () => {
    const { posted, leaf } = page(MAC);
    click(leaf, { metaKey: true, button: 2 });
    click(document.body, { metaKey: true });
    expect(posted).toEqual([]);
    click(leaf, { metaKey: true, shiftKey: true });
    expect(posted).toHaveLength(1);
  });

  it('stops intercepting once uninstalled', () => {
    const { seen, leaf, posted } = page(MAC);
    uninstall!();
    uninstall = null;
    click(leaf, { metaKey: true });
    expect(posted).toEqual([]);
    expect(seen).toContain('el:click');
  });
});
