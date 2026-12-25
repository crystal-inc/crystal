import { act, cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item, NotCarried, TokenItem } from '@repo/code-link/check';
import type { AgentTask } from '@repo/code-link/sync';
import * as tabActions from '@/features/editor/core/hooks/useEditorTabActions';
import * as fileProjects from '@/features/code-link/core/useFileProjects';
import {
  useCodeLinkStore,
  type CodeLinkState,
} from '@/features/code-link/core/codeLinkStore';
import { CodeView } from '@/features/code-link/ui/CodeView';
import { renderWithProductData } from '../../_test-utils';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const HIDDEN: NotCarried = {
  node: 'badge',
  name: 'Badge',
  what: 'the layer is hidden',
};
const TASK: AgentTask = {
  node: 'title',
  attr: 'fontSize',
  from: 18,
  to: 24,
  why: 'the constant also decides another layer',
};
const TOKEN: TokenItem = {
  verdict: 'design-ahead',
  path: 'color.accent',
  base: '#5b3df5',
  design: '#e8590c',
  code: '#5b3df5',
  where: 'src/app.js:1',
};
const CHECKED: Item = {
  verdict: 'ok',
  node: 'title',
  attr: 'text',
  base: 'Starter',
  design: 'Starter',
  code: 'Starter',
  literals: [],
};

/** The Code panel of a file whose one project was compared, with this outcome. */
async function panel(
  outcome: Partial<Pick<CodeLinkState, 'notCarried' | 'agentTasks'>> & {
    tokens?: TokenItem[];
  },
) {
  vi.spyOn(tabActions, 'useEditorTabActions').mockReturnValue({} as never);
  vi.spyOn(fileProjects, 'useFileProjects').mockReturnValue({
    projects: [
      {
        project: { projectId: 'p1', name: 'Pricing' },
        attached: true,
        screens: [],
      },
    ],
    attach: null,
    error: null,
  } as never);
  const { doc } = await renderWithProductData(<CodeView />, { routed: true });
  const { tokens = [], notCarried = [], agentTasks = [] } = outcome;
  act(() =>
    useCodeLinkStore.getState().update(`${doc.id}/p1`, {
      changes: {
        report: { items: [CHECKED], tokens, violations: [], notCarried },
        revision: doc.getRevision(),
      } as never,
      notCarried,
      agentTasks,
    }),
  );
  return doc;
}

const NOTHING_DIFFERED =
  'At the last comparison, the linked layers had the same text, colors, corner radius, sizes and spacing in the design and the code. 1 properties checked.';
const agrees = () => screen.queryByText(NOTHING_DIFFERED);

describe('how the canvas and the code compare', () => {
  it('is that nothing compared differed, until the file changes', async () => {
    const doc = await panel({});
    expect(agrees()).toBeTruthy();
    act(() => void doc.addPage('Another page'));
    expect(agrees()).toBeNull();
    expect(
      screen.getByText(/This file changed after the last comparison/),
    ).toBeTruthy();
  });

  it.each([
    ['a change nothing compares', { notCarried: [HIDDEN] }],
    ['work for an agent', { agentTasks: [TASK] }],
    ['a token that differs', { tokens: [TOKEN] }],
  ])('is not that nothing differed with %s', async (_, outcome) => {
    await panel(outcome);
    expect(agrees()).toBeNull();
  });

  const notCarriedList = (count: number) =>
    within(
      screen.getByText(
        `Changed in the design, not carried to the code (${count})`,
      ).parentElement!,
    );

  it('lists what the design changed and nothing carries by layer, with nothing to press', async () => {
    await panel({
      notCarried: [
        HIDDEN,
        // another layer of the same name, and a token
        { node: 'badge-2', name: 'Badge', what: 'the layer was deleted' },
        { ...HIDDEN, what: 'a fill was added' },
        { token: 'size.gap', name: 'size.gap', what: 'the token was deleted' },
      ],
    });
    const list = notCarriedList(4);
    expect(list.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'Badge: the layer is hidden; a fill was added',
      'Badge: the layer was deleted',
      'size.gap: the token was deleted',
    ]);
    expect(list.queryByText(/more$/)).toBeNull();
    expect(list.queryByRole('button')).toBeNull();
  });

  it('keeps a long list of those short, with the rest one click away', async () => {
    const notCarried = Array.from({ length: 30 }, (_, i) => ({
      node: `layer-${i}`,
      name: `Layer ${i}`,
      what: 'a fill was added',
    }));
    await panel({ notCarried });
    const list = notCarriedList(30);
    const rest = list.getByText('and 20 more').closest('details')!;
    expect(rest.open).toBe(false);
    const inRest = within(rest).getAllByText(/^Layer/);
    expect(inRest).toHaveLength(20);
    expect(list.getAllByText(/^Layer/)).toHaveLength(30);
  });
});
