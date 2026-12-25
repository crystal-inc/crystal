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
  'At the last comparison nothing differed in what Crystal compares: text, colors, corner radius, sizes and spacing. 1 properties checked.';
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

  it('lists what the design changed and nothing carries, with nothing to press', async () => {
    await panel({
      notCarried: [HIDDEN, { ...HIDDEN, what: 'a fill was added' }],
    });
    const title = screen.getByText(
      'Changed in the design, not carried to the code (2)',
    );
    const list = within(title.parentElement!);
    expect(list.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'Badge: the layer is hidden',
      'Badge: a fill was added',
    ]);
    expect(list.queryByRole('button')).toBeNull();
  });
});
