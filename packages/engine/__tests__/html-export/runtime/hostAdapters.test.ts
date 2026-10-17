// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStandaloneHostAdapter,
  createTwinHostAdapter,
  type StandalonePage,
} from '../../../src/html-export/runtime/hostAdapters';
import { installResponsiveHtmlPreview } from '../../../src/html-export/responsiveRuntime';
import type { ResponsiveDocument } from '../../../src/html-export/responsiveModel';
import type { TwinToHostMessage } from '../../../src/html-export/twin/bridgeMessages';
import type { BehaviorHostAdapter } from '../../../src/html-export/runtime/types';

vi.mock('../../../src/html-export/responsiveRuntime', () => ({
  installResponsiveHtmlPreview: vi.fn(),
}));

let host: BehaviorHostAdapter | null = null;
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  host?.dispose();
  host = null;
  vi.restoreAllMocks();
  vi.mocked(installResponsiveHtmlPreview).mockClear();
  document.body.innerHTML = '';
});

describe('createTwinHostAdapter', () => {
  it('posts navigate, back, diagnostics and ready to the parent in the twin', () => {
    const posted: TwinToHostMessage[] = [];
    host = createTwinHostAdapter(window, (m) => posted.push(m));
    host.navigate('f2', 'e1');
    host.back();
    host.report({ entryId: 'e', nodeId: 'n', message: 'm' });
    host.patchFailed('x');
    host.ready();
    expect(posted).toEqual([
      { type: 'crystal:navigate', frameId: 'f2', entryId: 'e1' },
      { type: 'crystal:back' },
      { type: 'crystal:diagnostic', entryId: 'e', nodeId: 'n', message: 'm' },
      { type: 'crystal:patch-failed', message: 'x' },
      { type: 'crystal:ready' },
    ]);
  });

  it('defaults to posting to the parent window with any origin', () => {
    const postMessage = vi
      .spyOn(window.parent, 'postMessage')
      .mockImplementation(() => {});
    host = createTwinHostAdapter(window);
    host.ready();
    expect(postMessage).toHaveBeenCalledWith({ type: 'crystal:ready' }, '*');
  });

  it('truncates messages to the bridge limit and reports an unpostable navigation', () => {
    const posted: TwinToHostMessage[] = [];
    host = createTwinHostAdapter(window, (m) => posted.push(m));
    host.report({ entryId: 'e', nodeId: 'n', message: 'm'.repeat(5000) });
    host.patchFailed('p'.repeat(5000));
    host.navigate('f'.repeat(300), 'e1');
    expect(posted[0]).toMatchObject({ message: 'm'.repeat(2000) });
    expect(posted[1]).toMatchObject({ message: 'p'.repeat(2000) });
    expect(posted[2]).toMatchObject({
      type: 'crystal:diagnostic',
      entryId: 'e1',
    });
  });

  it('keeps the twin from navigating itself away on a link click', () => {
    host = createTwinHostAdapter(window, () => {});
    document.body.innerHTML =
      '<main><a id="away" href="https://example.com"><span>go</span></a><a id="anchor" href="#x">x</a></main>';
    const away = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelector('#away span')!.dispatchEvent(away);
    expect(away.defaultPrevented).toBe(true);
    const anchor = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.getElementById('anchor')!.dispatchEvent(anchor);
    expect(anchor.defaultPrevented).toBe(false);
  });

  it('forwards input until disposed, and stops guarding links after', () => {
    const posted: TwinToHostMessage[] = [];
    host = createTwinHostAdapter(window, (m) => posted.push(m));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }),
    );
    expect(posted).toHaveLength(1);
    host.dispose();
    host = null;
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }),
    );
    expect(posted).toHaveLength(1);
    document.body.innerHTML = '<a id="away" href="https://example.com">go</a>';
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    // Keep jsdom from attempting the navigation itself.
    document.body.addEventListener('click', (event) => {
      expect(event.defaultPrevented).toBe(false);
      event.preventDefault();
    });
    document.getElementById('away')!.dispatchEvent(click);
  });
});

describe('createStandaloneHostAdapter', () => {
  function pages(
    models: Partial<Record<'A' | 'B' | 'C', ResponsiveDocument>> = {},
  ) {
    return (['A', 'B', 'C'] as const).map((rootKey, index): StandalonePage => {
      const main = document.createElement('main');
      main.dataset.crystalRoot = rootKey;
      main.hidden = index > 0;
      document.body.append(main);
      return { rootKey, main, model: models[rootKey] ?? null };
    });
  }

  it('swaps the visible page in standalone and walks back along its history', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const list = pages();
    const [A, B, C] = list.map((page) => page.main) as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    host = createStandaloneHostAdapter(window, list);
    host.navigate('B', 'e1');
    expect([A.hidden, B.hidden, C.hidden]).toEqual([true, false, true]);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    host.navigate('C', 'e1');
    host.back();
    expect([B.hidden, C.hidden]).toEqual([false, true]);
    host.back();
    expect([A.hidden, B.hidden]).toEqual([false, true]);
    host.back();
    expect(A.hidden).toBe(false);
    host.navigate('missing', 'e1');
    expect(warn).toHaveBeenCalledWith(
      '[crystal]',
      'e1',
      expect.stringContaining('missing'),
    );
    expect(A.hidden).toBe(false);
  });

  it('lays a page out the first time it is shown, and never the starting page', () => {
    const model = {
      roots: ['B'],
      width: 10,
      height: 10,
      nodes: [],
    } as ResponsiveDocument;
    const list = pages({ A: model, B: model });
    host = createStandaloneHostAdapter(window, list);
    expect(installResponsiveHtmlPreview).not.toHaveBeenCalled();
    host.navigate('B', 'e1');
    host.back();
    host.navigate('B', 'e1');
    expect(installResponsiveHtmlPreview).toHaveBeenCalledTimes(1);
    expect(installResponsiveHtmlPreview).toHaveBeenCalledWith(
      model,
      list[1]!.main,
    );
  });

  it('reports diagnostics to the console', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    host = createStandaloneHostAdapter(window, pages());
    host.report({ entryId: 'e9', nodeId: 'n', message: 'boom' });
    expect(warn).toHaveBeenCalledWith('[crystal]', 'e9', 'boom');
  });
});
