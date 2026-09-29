import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell/metrics';

// Execute the script that the native builder embeds, before any product UI.
const nativeRoot = resolve(__dirname, '../src-tauri/src');
const builder = readFileSync(resolve(nativeRoot, 'lib.rs'), 'utf8');
const initializationScript = /append_invoke_initialization_script\(\s*include_str!\(\s*"platform\/macos\/windowDrag.js"\s*\)\s*\)/.test(builder)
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
    Object.defineProperty(dom.window, '__TAURI_INTERNALS__', { value: { invoke } });
    dom.window.eval(initializationScript);
  });

  afterEach(() => dom.window.close());

  function mouse(target: Element, type = 'mousedown', init: MouseEventInit = {}) {
    const event = new dom.window.MouseEvent(type, {
      bubbles: true, cancelable: true, composed: true,
      clientX: 180, clientY: 20, button: 0, detail: 1, ...init,
    });
    target.dispatchEvent(event);
    return event;
  }

  it('drags the empty window before React or any route has mounted', () => {
    const event = mouse(dom.window.document.body);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin:window|start_dragging');
    expect(event.defaultPrevented).toBe(true);
  });

  it('keeps dragging after login, loading, error and editor DOM replace each other', () => {
    for (const content of [
      '<main>Sign in</main>', '<div role="status">Loading</div>',
      '<div role="alert"><p>Could not open workspace</p></div>',
      '<header><div><h2>Tokens</h2></div></header>',
    ]) {
      dom.window.document.body.innerHTML = content;
      mouse(dom.window.document.body.querySelector('*')!);
    }
    expect(invoke).toHaveBeenCalledTimes(4);
  });

  it('owns the gesture even when the displayed content stops propagation', () => {
    const content = dom.window.document.createElement('div');
    dom.window.document.body.append(content);
    const viewHandler = vi.fn((event: Event) => event.stopPropagation());
    content.addEventListener('mousedown', viewHandler);
    mouse(content);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin:window|start_dragging');
    expect(viewHandler).not.toHaveBeenCalled();
  });

  it('does not duplicate the built-in Tauri drag-region gesture', () => {
    dom.window.document.body.innerHTML = '<div data-tauri-drag-region></div>';
    const builtInHandler = vi.fn();
    dom.window.document.addEventListener('mousedown', builtInHandler);
    mouse(dom.window.document.body.firstElementChild!);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(builtInHandler).not.toHaveBeenCalled();
  });

  it.each([-1, APP_SHELL_BAR_HEIGHT, APP_SHELL_BAR_HEIGHT + 20])(
    'leaves product interactions at y=%s alone', (clientY) => {
      const event = mouse(dom.window.document.body, 'mousedown', { clientY });
      expect(invoke).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    },
  );

  it('uses the full width and the last pixel of the permanent titlebar', () => {
    mouse(dom.window.document.body, 'mousedown', {
      clientX: dom.window.innerWidth - 1, clientY: APP_SHELL_BAR_HEIGHT - 0.5,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    '<button><span>Back</span></button>',
    '<button><svg><path /></svg></button>',
    '<a href="/profile"><span>Profile</span></a>',
    '<input>', '<select><option>Theme</option></select>', '<textarea></textarea>',
    '<label>Remember me</label>', '<summary>Details</summary>',
    '<div role="tab">Page</div>', '<div role="menuitem">Rename</div>',
    '<div role="slider"></div>', '<div role="separator"></div>',
    '<div role="combobox"></div>', '<div tabindex="0">Custom control</div>',
    '<div contenteditable><span>Name</span></div>', '<div draggable="true">Tab</div>',
    '<div data-tauri-drag-region="false"><span>Custom gesture</span></div>',
  ])('preserves titlebar controls and their children: %s', (content) => {
    dom.window.document.body.innerHTML = content;
    const target = dom.window.document.body.querySelector('span, path')
      ?? dom.window.document.body.firstElementChild!;
    const controlHandler = vi.fn();
    target.addEventListener('mousedown', controlHandler);
    const event = mouse(target);
    expect(invoke).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(controlHandler).toHaveBeenCalledTimes(1);
  });

  it('respects controls inside a shadow root', () => {
    const host = dom.window.document.createElement('div');
    dom.window.document.body.append(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<button><span>Close</span></button>';
    mouse(shadow.querySelector('span')!);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('also drags a taller titlebar whose background is covered by its children', () => {
    dom.window.document.body.innerHTML = '<header data-native-window-titlebar><span>Crystal</span></header>';
    const header = dom.window.document.querySelector('header')!;
    header.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 1024, 56);
    mouse(header.firstElementChild!, 'mousedown', { clientY: 50 });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2])('does not drag with mouse button %s', (button) => {
    mouse(dom.window.document.body, 'mousedown', { button });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps macOS double-click zoom on mouseup, without a second drag', () => {
    mouse(dom.window.document.body, 'mousedown', { detail: 2 });
    expect(invoke).not.toHaveBeenCalled();
    mouse(dom.window.document.body, 'mouseup', { detail: 2 });
    expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin:window|internal_toggle_maximize');
  });

  it('cancels double-click zoom if the pointer moves, even if it returns', () => {
    const builtInHandler = vi.fn();
    dom.window.document.addEventListener('mouseup', builtInHandler);
    mouse(dom.window.document.body, 'mousedown', { detail: 2 });
    mouse(dom.window.document.body, 'mousemove', { clientX: 181 });
    mouse(dom.window.document.body, 'mouseup', { detail: 2 });
    expect(invoke).not.toHaveBeenCalled();
    expect(builtInHandler).not.toHaveBeenCalled();
  });

  it('does not zoom when a double-click ends on a control', () => {
    mouse(dom.window.document.body, 'mousedown', { detail: 2 });
    dom.window.document.body.innerHTML = '<button>Back</button>';
    mouse(dom.window.document.body.firstElementChild!, 'mouseup', { detail: 2 });
    expect(invoke).not.toHaveBeenCalled();
  });
});
