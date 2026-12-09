import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell/metrics';

// Execute the script that the native builder embeds, before any product UI.
const nativeRoot = resolve(__dirname, '../src-tauri/src');
const builder = readFileSync(resolve(nativeRoot, 'lib.rs'), 'utf8');
const initializationScript =
  /append_invoke_initialization_script\(\s*include_str!\(\s*"platform\/macos\/windowDrag.js"\s*\)\s*\)/.test(
    builder,
  )
    ? readFileSync(resolve(nativeRoot, 'platform/macos/windowDrag.js'), 'utf8')
    : '';

describe('native window titlebar dragging', () => {
  let dom: JSDOM;
  const invoke = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    invoke.mockClear();
    dom = new JSDOM('<html><body></body></html>', {
      url: 'tauri://localhost',
      runScripts: 'outside-only',
    });
    Object.defineProperty(dom.window, '__TAURI_INTERNALS__', {
      value: { invoke },
    });
    dom.window.eval(initializationScript);
  });

  afterEach(() => dom.window.close());

  function mouse(
    target: Element,
    type = 'mousedown',
    init: MouseEventInit = {},
  ) {
    const event = new dom.window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: 180,
      clientY: 20,
      button: 0,
      detail: 1,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  }

  it('drags the empty window and keeps dragging across route replacements', () => {
    const body = dom.window.document.body;
    expect(mouse(body).defaultPrevented).toBe(true);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'plugin:window|start_dragging',
    );

    for (const [index, content] of [
      '<main>Sign in</main>',
      '<div role="status">Loading</div>',
      '<div role="alert"><p>Could not open workspace</p></div>',
      '<header><div><h2>Tokens</h2></div></header>',
    ].entries()) {
      body.innerHTML = content;
      const event = mouse(body.firstElementChild!);
      expect(event.defaultPrevented, content).toBe(true);
      expect(invoke, content).toHaveBeenCalledTimes(index + 2);
      expect(invoke, content).toHaveBeenLastCalledWith(
        'plugin:window|start_dragging',
      );
    }
  });

  it('captures dragging before product and legacy drag-region handlers', () => {
    const body = dom.window.document.body;
    const content = dom.window.document.createElement('div');
    body.append(content);
    const viewHandler = vi.fn((event: Event) => event.stopPropagation());
    content.addEventListener('mousedown', viewHandler);
    mouse(content);

    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'plugin:window|start_dragging',
    );
    expect(viewHandler).not.toHaveBeenCalled();

    body.innerHTML = '<div data-tauri-drag-region></div>';
    const builtInHandler = vi.fn();
    dom.window.document.addEventListener('mousedown', builtInHandler);
    mouse(body.firstElementChild!);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('plugin:window|start_dragging');
    expect(builtInHandler).not.toHaveBeenCalled();
  });

  it('honors titlebar boundaries, mouse buttons and taller shell headers', () => {
    const body = dom.window.document.body;
    for (const clientY of [
      -1,
      APP_SHELL_BAR_HEIGHT,
      APP_SHELL_BAR_HEIGHT + 20,
    ]) {
      const event = mouse(body, 'mousedown', { clientY });
      expect(invoke, `outside titlebar at y=${clientY}`).not.toHaveBeenCalled();
      expect(event.defaultPrevented, `outside titlebar at y=${clientY}`).toBe(
        false,
      );
    }
    for (const button of [1, 2]) {
      const event = mouse(body, 'mousedown', { button });
      expect(invoke, `non-primary button ${button}`).not.toHaveBeenCalled();
      expect(event.defaultPrevented, `non-primary button ${button}`).toBe(
        false,
      );
    }

    expect(
      mouse(body, 'mousedown', {
        clientX: dom.window.innerWidth - 1,
        clientY: APP_SHELL_BAR_HEIGHT - 0.5,
      }).defaultPrevented,
    ).toBe(true);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'plugin:window|start_dragging',
    );

    body.innerHTML =
      '<header data-native-window-titlebar><span>Crystal</span></header>';
    const header = dom.window.document.querySelector('header')!;
    header.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 1024, 56);
    expect(
      mouse(header.firstElementChild!, 'mousedown', { clientY: 50 })
        .defaultPrevented,
    ).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('plugin:window|start_dragging');
  });

  it('lets controls and their light-DOM and shadow children keep the gesture', () => {
    const body = dom.window.document.body;
    const controls = [
      '<button><span>Back</span></button>',
      '<button><svg><path /></svg></button>',
      '<a href="/profile"><span>Profile</span></a>',
      '<input>',
      '<select><option>Theme</option></select>',
      '<textarea></textarea>',
      '<label>Remember me</label>',
      '<summary>Details</summary>',
      '<div role="tab">Page</div>',
      '<div role="menuitem">Rename</div>',
      '<div role="slider"></div>',
      '<div role="separator"></div>',
      '<div role="combobox"></div>',
      '<div tabindex="0">Custom control</div>',
      '<div contenteditable><span>Name</span></div>',
      '<div draggable="true">Tab</div>',
      '<div data-tauri-drag-region="false"><span>Custom gesture</span></div>',
    ];
    function expectControlGesture(target: Element, description: string) {
      const controlHandler = vi.fn();
      target.addEventListener('mousedown', controlHandler);
      const event = mouse(target);
      expect(invoke, description).not.toHaveBeenCalled();
      expect(event.defaultPrevented, description).toBe(false);
      expect(controlHandler, description).toHaveBeenCalledTimes(1);
    }
    for (const content of controls) {
      body.innerHTML = content;
      const target =
        body.querySelector('span, path') ?? body.firstElementChild!;
      expectControlGesture(target, content);
    }

    body.innerHTML = '<div></div>';
    const shadow = body.firstElementChild!.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<button><span>Close</span></button>';
    expectControlGesture(
      shadow.querySelector('span')!,
      'shadow button descendant',
    );
  });

  it('cancels the zoom on movement or a control release and commits a stationary double click', () => {
    const body = dom.window.document.body;
    const builtInHandler = vi.fn();
    dom.window.document.addEventListener('mouseup', builtInHandler);

    expect(mouse(body, 'mousedown', { detail: 2 }).defaultPrevented).toBe(true);
    mouse(body, 'mousemove', { clientX: 181 });
    expect(mouse(body, 'mouseup', { detail: 2 }).defaultPrevented).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
    expect(builtInHandler).not.toHaveBeenCalled();

    expect(mouse(body, 'mousedown', { detail: 2 }).defaultPrevented).toBe(true);
    body.innerHTML = '<button>Back</button>';
    expect(
      mouse(body.firstElementChild!, 'mouseup', { detail: 2 }).defaultPrevented,
    ).toBe(true);
    expect(invoke).not.toHaveBeenCalled();

    body.innerHTML = '';
    expect(mouse(body, 'mousedown', { detail: 2 }).defaultPrevented).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
    mouse(body, 'mouseup', { detail: 2 });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'plugin:window|internal_toggle_maximize',
    );
  });
});
