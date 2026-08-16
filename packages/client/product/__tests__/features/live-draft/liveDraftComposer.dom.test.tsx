import { StrictMode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { LiveDraftComposer } from '@/features/live-draft/LiveDraftComposer';
import type { DraftGatewayV1, DraftViewEventV1 } from '@/features/live-draft';
import type { LiveDraftDependenciesV1 } from '@/features/live-draft';

afterEach(cleanup);

/**
 * The run only ever hands this straight back to `applyCandidate`, which is injected here, so nothing
 * in the test reads a single field off it. Opening a real `WorkspaceTesting` document would buy no
 * assertion and cost an IndexedDB boot per case.
 */
const DOC = {
  workspaceId: 'live-draft-composer-test',
} as unknown as WorkspaceDoc;

const CANDIDATE: DraftViewEventV1 = Object.freeze({
  kind: 'candidate',
  candidateId: 'candidate-1',
  rootIds: ['root-1'],
  operations: [],
  snapshot: {},
  resources: {},
});

interface ScriptedGateway {
  readonly gateway: DraftGatewayV1;
  /** Every prompt the surface actually asked for, in order. */
  readonly prompts: string[];
  readonly signals: AbortSignal[];
  emit(event: DraftViewEventV1): void;
  end(): void;
}

/**
 * A gateway whose stream the test drives event by event, so a case can observe the surface DURING a
 * run rather than only after it. It stays open until `end()`, an abort, or a terminal event the run
 * itself stops consuming on.
 */
function scriptedGateway(): ScriptedGateway {
  const queue: DraftViewEventV1[] = [];
  const prompts: string[] = [];
  const signals: AbortSignal[] = [];
  let wake: (() => void) | null = null;
  let ended = false;

  const nudge = (): void => {
    const resume = wake;
    wake = null;
    resume?.();
  };

  return {
    prompts,
    signals,
    emit: (event) => {
      queue.push(event);
      nudge();
    },
    end: () => {
      ended = true;
      nudge();
    },
    gateway: {
      async *generate(prompt, signal) {
        prompts.push(prompt);
        signals.push(signal);
        signal.addEventListener('abort', nudge);
        try {
          for (;;) {
            const next = queue.shift();
            if (next !== undefined) {
              yield next;
              continue;
            }
            if (ended || signal.aborted) return;
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        } finally {
          signal.removeEventListener('abort', nudge);
        }
      },
    },
  };
}

function dependencies(
  gateway: DraftGatewayV1,
  overrides: Partial<LiveDraftDependenciesV1> = {},
): LiveDraftDependenciesV1 {
  return {
    gateway,
    getLocalScene: () => null,
    getDoc: () => DOC,
    getSlotPlacement: () => ({ x: 0, y: 0, width: 960 }),
    applyCandidate: vi.fn(async () => ['root-1']),
    select: vi.fn(),
    focus: vi.fn(),
    focusBounds: vi.fn(),
    ...overrides,
  };
}

const PLANNED: DraftViewEventV1 = Object.freeze({
  kind: 'planned',
  sections: [
    { id: 's1', intent: 'A hero with the bakery name' },
    { id: 's2', intent: 'A footer with opening hours' },
  ],
});

/** `@testing-library/jest-dom` is not installed for this package, so disabled state is read directly. */
const submitButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: 'Start draft' }) as HTMLButtonElement;

const cancelButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: 'Cancel draft' }) as HTMLButtonElement;

const sectionTexts = (): (string | null)[] =>
  within(screen.getByRole('list', { name: 'Planned sections' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

async function describeAndSubmit(
  user: ReturnType<typeof userEvent.setup>,
  description: string,
): Promise<void> {
  await user.type(
    screen.getByRole('textbox', { name: 'Describe a design' }),
    description,
  );
  await user.click(screen.getByRole('button', { name: 'Start draft' }));
}

describe('live draft composer', () => {
  it('submits the typed description and shows the planned sections', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    render(<LiveDraftComposer dependencies={dependencies(scripted.gateway)} />);

    // Typed with surrounding whitespace: what reaches the gateway is the description, not the
    // keystrokes.
    await describeAndSubmit(user, '  a landing page for a bakery  ');

    expect(scripted.prompts).toEqual(['a landing page for a bakery']);

    await act(async () => {
      scripted.emit(PLANNED);
    });

    expect(sectionTexts()).toEqual([
      'A hero with the bakery nameNot finished',
      'A footer with opening hoursNot finished',
    ]);

    await act(async () => {
      scripted.emit({ kind: 'section-complete', sectionId: 's1' });
    });

    expect(sectionTexts()).toEqual([
      'A hero with the bakery nameFinished',
      'A footer with opening hoursNot finished',
    ]);
  });

  it('sits on the shared opaque editor-chrome card', () => {
    const scripted = scriptedGateway();
    render(<LiveDraftComposer dependencies={dependencies(scripted.gateway)} />);

    // Not a colour assertion — a claim that the surface comes from the app's chrome primitive
    // rather than from class names of its own. The first version of this component styled itself
    // with `bg-editor-surface` and `--editor-surface-shadow`, neither of which is defined anywhere
    // in the repo, so it rendered transparent and shadowless over the canvas.
    expect(
      screen
        .getByRole('form', { name: 'Draft a design' })
        .closest('[data-floating-container]'),
    ).not.toBeNull();
  });

  it('states that planning is running before the plan arrives', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    render(<LiveDraftComposer dependencies={dependencies(scripted.gateway)} />);

    await describeAndSubmit(user, 'a bakery site');

    // This window is bounded only by the planner's 120s deadline. Before this status existed the
    // surface said nothing at all for its whole length, and a screen-reader user got even less —
    // the only live region on the surface lives inside the section list, which does not exist yet.
    const status = await screen.findByRole('status');
    expect(status.textContent).toBe('Planning your design…');
    expect(screen.queryByRole('list', { name: 'Planned sections' })).toBeNull();

    await act(async () => {
      scripted.emit(PLANNED);
    });

    // It is replaced by the plan, not stacked on top of it: the sections ARE the status once they
    // exist, and two statements about one run would be one too many.
    expect(screen.queryByRole('status')).toBeNull();
    expect(
      screen.getByRole('list', { name: 'Planned sections' }),
    ).not.toBeNull();
  });

  it('announces a section finishing through a polite live region', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    render(<LiveDraftComposer dependencies={dependencies(scripted.gateway)} />);

    await describeAndSubmit(user, 'a bakery site');
    await act(async () => {
      scripted.emit(PLANNED);
    });

    const live = screen.getByRole('list', { name: 'Planned sections' });
    expect(live.getAttribute('aria-live')).toBe('polite');
    // The visible intent is truncated, so a sighted user needs the full text on hover to read what
    // a screen reader already announces in full.
    expect(
      within(live).getByTitle('A hero with the bakery name').textContent,
    ).toBe('A hero with the bakery name');
    const announced = live.textContent;

    await act(async () => {
      scripted.emit({ kind: 'section-complete', sectionId: 's1' });
    });

    // The SAME node, still mounted, with different content — which is what a live region announces.
    // A list rebuilt from scratch, or one without the attribute, says nothing at all.
    expect(screen.getByRole('list', { name: 'Planned sections' })).toBe(live);
    expect(live.textContent).not.toBe(announced);
    expect(live.textContent).toContain('Finished');
  });

  it('disables submit while a draft is running', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    render(<LiveDraftComposer dependencies={dependencies(scripted.gateway)} />);

    await describeAndSubmit(user, 'a pricing page');

    await waitFor(() => expect(submitButton().disabled).toBe(true));
    expect(scripted.prompts).toEqual(['a pricing page']);
  });

  it('offers cancel while running and returns to idle when used', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    render(<LiveDraftComposer dependencies={dependencies(scripted.gateway)} />);

    await describeAndSubmit(user, 'a dashboard');
    await act(async () => {
      scripted.emit(PLANNED);
    });
    expect(screen.getByRole('list', { name: 'Planned sections' })).toBeTruthy();

    await user.click(cancelButton());

    expect(scripted.signals[0]?.aborted).toBe(true);
    expect(screen.queryByRole('list', { name: 'Planned sections' })).toBeNull();
    expect(submitButton().disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull();
  });

  it('refuses to cancel a draft that is already being committed', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    let finishApply: (rootIds: readonly string[]) => void = () => {};
    const applyCandidate = vi.fn(
      () =>
        new Promise<readonly string[]>((resolve) => {
          finishApply = resolve;
        }),
    );
    render(
      <LiveDraftComposer
        dependencies={dependencies(scripted.gateway, { applyCandidate })}
      />,
    );

    await describeAndSubmit(user, 'a settings screen');
    await act(async () => {
      scripted.emit(PLANNED);
      scripted.emit(CANDIDATE);
    });

    await waitFor(() => expect(applyCandidate).toHaveBeenCalledTimes(1));
    expect(cancelButton().disabled).toBe(true);

    await act(async () => {
      finishApply(['root-1']);
    });

    expect(screen.getByRole('status').textContent).toBe(
      'The draft was added to your canvas.',
    );
  });

  it('says plainly when a draft could not be produced', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    render(<LiveDraftComposer dependencies={dependencies(scripted.gateway)} />);

    await describeAndSubmit(user, 'a checkout flow');
    await act(async () => {
      scripted.emit({ kind: 'failed' });
    });

    const failure = screen.getByRole('alert');
    expect(failure.textContent).toBe(
      'That draft could not be produced. Nothing was added to your canvas.',
    );
    // A class assertion on purpose: in jsdom the only observable of "a failure does not read like a
    // success" is the token, and the two lines were previously styled identically.
    expect(failure.className).toContain('text-danger');
    expect(screen.queryByRole('list', { name: 'Planned sections' })).toBeNull();
    expect(submitButton().disabled).toBe(false);
  });

  it('refuses an empty or whitespace-only description', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    render(<LiveDraftComposer dependencies={dependencies(scripted.gateway)} />);

    const field = screen.getByRole('textbox', { name: 'Describe a design' });
    await user.type(field, '   ');

    expect(submitButton().disabled).toBe(true);

    await user.type(field, '{Enter}');

    expect(scripted.prompts).toEqual([]);

    // The disabled default button is what blocks implicit submission, so the assertion above cannot
    // reach the submit handler at all. `fireEvent` is the documented exception for a programmatic
    // submit — without it, the handler's own refusal would be untested and a mutation that deletes
    // it would survive.
    fireEvent.submit(screen.getByRole('form', { name: 'Draft a design' }));

    expect(scripted.prompts).toEqual([]);
  });

  it('starts a draft under StrictMode', async () => {
    const scripted = scriptedGateway();
    const user = userEvent.setup();
    render(
      <StrictMode>
        <LiveDraftComposer dependencies={dependencies(scripted.gateway)} />
      </StrictMode>,
    );

    await describeAndSubmit(user, 'a blog index');
    await act(async () => {
      scripted.emit(PLANNED);
    });

    expect(scripted.prompts).toEqual(['a blog index']);
    expect(sectionTexts()).toHaveLength(2);
  });
});
