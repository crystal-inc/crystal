import {
  BrowserExecutionSchema,
  BrowserWorkspaceInputSchema,
  type BrowserExecution,
  type BrowserPage,
  type BrowserWorkspaceInput,
} from '../../browser';
import {
  BrowserExecutionV1Schema,
  BrowserInputV1Schema,
  type BrowserPageV1,
} from './v1';

/**
 * A browser request as the device transport carries it: the current input, or
 * an older one a deployed server still sends. Admit it with `admitBrowserInput`.
 */
export type BrowserWireInput = Readonly<{ action: string }> &
  Readonly<Record<string, unknown>>;

/** What an executor does with a received browser request. */
export type AdmittedBrowserInput =
  | { readonly kind: 'current'; readonly input: BrowserWorkspaceInput }
  /** An older request with a fixed answer, already in the current result shape. */
  | { readonly kind: 'answered'; readonly execution: BrowserExecution }
  /** An older request naming a browser view; no view exists any more. */
  | { readonly kind: 'refused'; readonly message: string };

const UNKNOWN_VIEW =
  'unknown-view: Crystal has no browser views; use open or place_on_canvas with a url';

/**
 * Admits a received browser request. Older inputs normalise to the current
 * one where they mean the same thing — a new-tab `open` becomes a hidden
 * `open` and its placement is dropped — list answers with no views, and every
 * action on a `viewId` is refused as `unknown-view`. `null` is not a request.
 */
export function admitBrowserInput(value: unknown): AdmittedBrowserInput | null {
  const current = BrowserWorkspaceInputSchema.safeParse(value);
  if (current.success) return { kind: 'current', input: current.data };
  const legacy = BrowserInputV1Schema.safeParse(value);
  if (!legacy.success) return null;
  const input = legacy.data;
  switch (input.action) {
    case 'list':
      return { kind: 'answered', execution: { result: { views: [] } } };
    case 'open':
      return input.viewId === undefined
        ? { kind: 'current', input: { action: 'open', url: input.url } }
        : { kind: 'refused', message: UNKNOWN_VIEW };
    case 'place_on_canvas':
      return input.url !== undefined &&
        (!input.element || 'selector' in input.element)
        ? {
            kind: 'current',
            input: {
              action: 'place_on_canvas',
              url: input.url,
              ...(input.element
                ? { element: { selector: input.element.selector } }
                : {}),
              ...(input.pageId !== undefined ? { pageId: input.pageId } : {}),
            },
          }
        : { kind: 'refused', message: UNKNOWN_VIEW };
    case 'screenshot':
    case 'reload':
      return { kind: 'refused', message: UNKNOWN_VIEW };
  }
}

function currentPage({
  spaceId: _space,
  paneId: _pane,
  position: _position,
  ...page
}: BrowserPageV1): BrowserPage {
  return page;
}

/**
 * Admits a browser result a client sent: the current shape, or one from a
 * client with browser views, whose Space pane fields are dropped.
 */
export function admitBrowserExecution(value: unknown): BrowserExecution | null {
  const current = BrowserExecutionSchema.safeParse(value);
  if (current.success) return current.data;
  const legacy = BrowserExecutionV1Schema.safeParse(value);
  if (!legacy.success) return null;
  const { result, image } = legacy.data;
  const upgraded =
    'views' in result
      ? { views: result.views.map(currentPage) }
      : 'placed' in result
        ? {
            placed: {
              ...result.placed,
              ...(result.placed.view
                ? { view: currentPage(result.placed.view) }
                : {}),
            },
          }
        : currentPage(result);
  return { result: upgraded, ...(image ? { image } : {}) };
}
