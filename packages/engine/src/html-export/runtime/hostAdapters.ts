import { installResponsiveHtmlPreview } from '../responsiveRuntime';
import type { ResponsiveDocument } from '../responsiveModel';
import {
  TWIN_MESSAGE_LIMITS,
  type TwinToHostMessage,
} from '../twin/bridgeMessages';
import { installInputForwarding } from './inputForwarding';
import { installTwinInspect } from './twinInspect';
import { errorMessage, type BehaviorHostAdapter } from './types';

/** Everything that follows a URL when activated: HTML and SVG links, image-map areas. */
const LINK_SELECTOR = 'a[href],area[href],a[*|href]';

/** A link's target as authored; SVG links may carry it as `xlink:href`. */
function linkHref(link: Element): string {
  return (
    link.getAttribute('href') ??
    link.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ??
    ''
  );
}

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

/**
 * The host of the live twin: everything the runtime asks for is posted to the
 * editor that owns the iframe, and the twin never navigates itself away — a
 * link click is kept in the page unless it is an in-page `#` anchor. The
 * editor's shortcuts and wheels are forwarded too, and a primary-modifier click
 * selects its layer in the editor instead of reaching the page. Holding that
 * modifier turns on inspect mode (`installTwinInspect`): the editor draws the
 * canvas's hover and selection outlines over the twin from geometry it posts.
 */
export function createTwinHostAdapter(
  win: Window,
  post: (message: TwinToHostMessage) => void = (message) =>
    win.parent.postMessage(message, '*'),
): BehaviorHostAdapter {
  const id = TWIN_MESSAGE_LIMITS.id;
  const limit = TWIN_MESSAGE_LIMITS.message;
  const report = (entryId: string, nodeId: string, message: string): void =>
    post({
      type: 'crystal:diagnostic',
      entryId: clip(entryId, id),
      nodeId: clip(nodeId, id),
      message: clip(message, limit),
    });
  const removeInput = installInputForwarding(win, post);
  const removeInspect = installTwinInspect(win, post);
  const onClick = (event: MouseEvent): void => {
    const target = (event.composedPath()[0] ??
      event.target) as Partial<Element> | null;
    const link =
      typeof target?.closest === 'function'
        ? target.closest(LINK_SELECTOR)
        : null;
    if (!link) return;
    if (linkHref(link).startsWith('#')) return;
    event.preventDefault();
  };
  // `auxclick` covers a middle click, which would open the link elsewhere.
  win.addEventListener('click', onClick, true);
  win.addEventListener('auxclick', onClick, true);
  let disposed = false;
  return {
    navigate(frameId, entryId) {
      // The host's parser refuses an id past the limit, so a navigation that
      // could never arrive is reported instead of silently lost.
      if (frameId.length === 0 || frameId.length > id || entryId.length > id)
        report(
          entryId,
          '',
          `navigate(${JSON.stringify(clip(frameId, 64))}): frame id is not a valid target`,
        );
      else post({ type: 'crystal:navigate', frameId, entryId });
    },
    back: () => post({ type: 'crystal:back' }),
    report: ({ entryId, nodeId, message }) => report(entryId, nodeId, message),
    patchFailed: (message) =>
      post({ type: 'crystal:patch-failed', message: clip(message, limit) }),
    ready: () => post({ type: 'crystal:ready' }),
    dispose() {
      if (disposed) return;
      disposed = true;
      removeInput();
      removeInspect();
      win.removeEventListener('click', onClick, true);
      win.removeEventListener('auxclick', onClick, true);
    },
  };
}

/** Pages `back` can return through; the oldest is dropped past this. */
export const MAX_STANDALONE_HISTORY = 50;

/** One page of a standalone document: a frame rendered as its own `<main>`. */
export interface StandalonePage {
  readonly rootKey: string;
  /**
   * The node id `crystal.navigate` names for this page; defaults to
   * `rootKey`, which differs from it only for a component-instance root.
   */
  readonly nodeId?: string;
  readonly main: HTMLElement;
  readonly model: ResponsiveDocument | null;
}

/**
 * The host of a standalone file: a navigation shows another page of the same
 * document and `back` returns along the pages shown. The page visible at
 * creation (the first not `hidden`, else the first) is where history starts;
 * its layout is the caller's. Another page is laid out the first time it is
 * shown, because a hidden page measures 0 wide. Diagnostics go to the console.
 */
export function createStandaloneHostAdapter(
  win: Window,
  pages: readonly StandalonePage[],
): BehaviorHostAdapter {
  // Owned by this adapter for the document's lifetime; keyed by page root.
  const byKey = new Map(pages.map((page) => [page.rootKey, page]));
  // What a navigation names (a node id) → the page root key it shows.
  const byNode = new Map(
    pages.map((page) => [page.nodeId ?? page.rootKey, page.rootKey]),
  );
  const start = pages.find((page) => !page.main.hidden) ?? pages[0];
  const laidOut = new Set<string>(start ? [start.rootKey] : []);
  const history: string[] = start ? [start.rootKey] : [];
  const warn = (entryId: string, message: string): void =>
    console.warn('[crystal]', entryId, message);
  const show = (key: string): void => {
    for (const page of pages) page.main.hidden = page.rootKey !== key;
    try {
      win.scrollTo(0, 0);
    } catch {
      // A host without scrolling (or a test DOM) keeps its position.
    }
    const page = byKey.get(key);
    if (!page || laidOut.has(key)) return;
    laidOut.add(key);
    if (page.model)
      try {
        installResponsiveHtmlPreview(page.model, page.main);
      } catch (error) {
        warn('', `layout failed: ${errorMessage(error)}`);
      }
  };
  return {
    navigate(frameId, entryId) {
      const key = byNode.get(frameId) ?? (byKey.has(frameId) ? frameId : null);
      if (key === null) {
        warn(
          entryId,
          `navigate(${JSON.stringify(frameId)}): frame is not part of this document`,
        );
        return;
      }
      if (history[history.length - 1] === key) return;
      history.push(key);
      if (history.length > MAX_STANDALONE_HISTORY) history.shift();
      show(key);
    },
    back() {
      if (history.length < 2) return;
      history.pop();
      show(history[history.length - 1]!);
    },
    report: ({ entryId, message }) => warn(entryId, message),
    patchFailed: (message) => console.error('[crystal] patch-failed', message),
    ready: () => {},
    dispose: () => {},
  };
}
