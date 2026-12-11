import { describe, expect, it } from 'vitest';
import {
  AgentEditorContextSchema,
  AgentSendMessageInputSchema,
  AgentSessionEventPayloadSchema,
} from '../../src/agent/contract';
import {
  BROWSER_TOOL,
  BrowserExecutionSchema,
  BrowserInputSchema,
} from '../../src/browser';
import {
  admitBrowserExecution,
  admitBrowserInput,
} from '../../src/compatibility/browser/index';
import {
  BrowserCallSchema,
  BrowserExecutionWireSchema,
} from '../../src/local-ai/browser-wire';

// Literal values a 1.0.0 client or server sent (release.json api-contracts
// tree 7d514eed, present at commit 435454e3c). `place_on_canvas` from a view
// was added after 1.0.0 and deployed until Spaces were removed.
const spaceContext = {
  pageId: 'page-1',
  selectedIds: ['hero'],
  space: {
    id: 'space:1',
    panes: [
      {
        id: 'left',
        position: 'left',
        view: {
          kind: 'canvas',
          documentId: 'file-1',
          pageId: 'page-1',
          title: 'Design',
          selectedIds: ['hero'],
          viewport: { x: -20, y: 80, width: 800, height: 400 },
        },
      },
      {
        id: 'right',
        position: 'right',
        view: {
          kind: 'browser',
          viewId: 'browser:op-1',
          title: 'Preview',
          url: 'http://localhost:5173/',
        },
      },
    ],
  },
};
const legacyPage = {
  viewId: 'browser:op-1',
  url: 'http://localhost:5173/',
  title: 'Preview',
  loading: false,
  selected: true,
  visible: true,
  focused: false,
  spaceId: 'space:1',
  paneId: 'right',
  position: 'right',
};
const image = { mediaType: 'image/png', base64: 'iVBORw0KGgo=' };

describe('1.0.0 editor context', () => {
  const current = { pageId: 'page-1', selectedIds: ['hero'] };

  it('admits a sent message with a Space and drops the Space', () => {
    const parsed = AgentSendMessageInputSchema.parse({
      sessionId: 'session-1',
      text: 'Make it bolder',
      editorContext: spaceContext,
    });
    expect(parsed.editorContext).toEqual(current);
  });

  it('reads a journalled queued turn with a Space as the current context', () => {
    const parsed = AgentSessionEventPayloadSchema.parse({
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Make it bolder',
      attachmentIds: [],
      editorContext: spaceContext,
    });
    expect(parsed).toMatchObject({ editorContext: current });
  });

  it('still refuses a malformed Space and offers none to writers', () => {
    expect(
      AgentSendMessageInputSchema.safeParse({
        sessionId: 'session-1',
        text: 'Make it bolder',
        editorContext: {
          ...spaceContext,
          space: { ...spaceContext.space, panes: [{ id: 'x' }] },
        },
      }).success,
    ).toBe(false);
    expect(AgentEditorContextSchema.safeParse(spaceContext).success).toBe(
      false,
    );
  });
});

describe('browser requests from a server with browser views', () => {
  it.each([
    [
      { action: 'open', url: 'https://example.com/' },
      { action: 'open', url: 'https://example.com/' },
    ],
    [
      { action: 'open', url: 'https://example.com/', placement: 'new-space' },
      { action: 'open', url: 'https://example.com/' },
    ],
    [
      {
        action: 'place_on_canvas',
        url: 'https://example.com/',
        element: { selector: 'main' },
        pageId: 'page-1',
      },
      {
        action: 'place_on_canvas',
        url: 'https://example.com/',
        element: { selector: 'main' },
        pageId: 'page-1',
      },
    ],
    [
      { action: 'inspect', url: 'https://example.com/' },
      { action: 'inspect', url: 'https://example.com/' },
    ],
  ])('admits %j as the current input', (raw, input) => {
    expect(BrowserCallSchema.shape.input.safeParse(raw).success).toBe(true);
    expect(admitBrowserInput(raw)).toEqual({ kind: 'current', input });
  });

  it('answers list with no views', () => {
    expect(admitBrowserInput({ action: 'list' })).toEqual({
      kind: 'answered',
      execution: { result: { views: [] } },
    });
  });

  it.each([
    { action: 'open', url: 'https://example.com/', viewId: 'browser:op-1' },
    { action: 'screenshot', viewId: 'browser:op-1', viewport: 'user' },
    { action: 'reload', viewId: 'browser:op-1' },
    { action: 'place_on_canvas', viewId: 'browser:op-1' },
    {
      action: 'place_on_canvas',
      viewId: 'browser:op-1',
      element: { point: { x: 10, y: 20 } },
    },
  ])('refuses %j as an unknown view', (raw) => {
    expect(admitBrowserInput(raw)).toMatchObject({
      kind: 'refused',
      message: expect.stringMatching(/^unknown-view: /),
    });
  });

  it('rejects what no release sent', () => {
    for (const raw of [
      { action: 'open', url: 'https://example.com/', placement: 'right-top' },
      { action: 'reload' },
      { action: 'place_on_canvas' },
      { action: 'teleport' },
    ]) {
      expect(admitBrowserInput(raw)).toBeNull();
      expect(BrowserCallSchema.shape.input.safeParse(raw).success).toBe(false);
    }
  });

  it('exposes only the current actions to the agent', () => {
    const schema = JSON.stringify(BROWSER_TOOL.inputJsonSchema);
    for (const word of ['viewId', 'placement', 'Space', 'list', 'reload'])
      expect(`${schema} ${BROWSER_TOOL.description}`).not.toContain(word);
    expect(
      BrowserInputSchema.safeParse({
        action: 'open',
        url: 'https://example.com/',
        placement: 'right',
      }).success,
    ).toBe(false);
  });
});

describe('browser results from a client with browser views', () => {
  const { spaceId: _s, paneId: _p, position: _q, ...currentPage } = legacyPage;

  it('drops the Space pane of a page, a list and a placement', () => {
    expect(admitBrowserExecution({ result: legacyPage, image })).toEqual({
      result: currentPage,
      image,
    });
    expect(admitBrowserExecution({ result: { views: [legacyPage] } })).toEqual({
      result: { views: [currentPage] },
    });
    const placed = {
      url: 'https://example.com/',
      name: 'Example',
      pageId: 'page-1',
      rootIds: ['root-1'],
    };
    expect(
      BrowserExecutionWireSchema.parse({
        result: { placed: { ...placed, view: legacyPage } },
      }),
    ).toEqual({ result: { placed: { ...placed, view: currentPage } } });
  });

  it('keeps the Space pane out of the current result and refuses unknown fields', () => {
    expect(
      BrowserExecutionSchema.safeParse({ result: legacyPage }).success,
    ).toBe(false);
    expect(admitBrowserExecution({ result: { ...legacyPage, extra: 1 } })).toBe(
      null,
    );
  });
});
