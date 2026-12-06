import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import {
  OverlayProvider,
  useOverlayDismissCapture,
} from '@repo/ui-kit/overlays';
import { AddTokenButton } from '@/features/tokens/panel/header/AddTokenButton';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { useTokenEditor } from '@/features/tokens/panel/editor/useTokenEditor';
import { renderWithDoc } from '../../../_test-utils';
import { parseTokenId } from '@repo/engine/tokens';
import { addTestSet } from '../../../_tokenTestUtils';
import { TokenLiveEditSession } from '@/features/editor/core/workspace/projections/TokenLiveEditProjection';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Editor({ onOutsideClick }: { onOutsideClick?: () => void }) {
  const editor = useTokenEditor();
  const capture = useOverlayDismissCapture();
  return (
    <>
      <button
        onClick={(event) =>
          void editor.openCreate({
            type: 'color',
            prefix: null,
            anchor: event.currentTarget.getBoundingClientRect(),
            trigger: event.currentTarget,
          })
        }
      >
        New variable
      </button>
      <div role='region' aria-label='Outside panel' onClick={onOutsideClick}>
        Inspector surface
      </div>
      <div {...capture}>
        <button onClick={onOutsideClick}>Canvas surface</button>
      </div>
      {editor.target && (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          registerFlush={editor.registerFlush}
          onClose={() => void editor.close()}
        />
      )}
    </>
  );
}

function NativeLikeEditor() {
  const editor = useTokenEditor();
  return (
    <>
      <div onMouseDown={(event) => event.preventDefault()}>
        <AddTokenButton
          onCreate={(anchor, trigger) =>
            void editor.openCreate({
              type: 'color',
              prefix: null,
              anchor,
              trigger,
            })
          }
        />
      </div>
      {editor.target && (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          registerFlush={editor.registerFlush}
          onClose={() => void editor.close()}
        />
      )}
    </>
  );
}

const ALPHA_ID = parseTokenId('overlay-alpha');
const BETA_ID = parseTokenId('overlay-beta');

function EditTokens() {
  const editor = useTokenEditor();
  const capture = useOverlayDismissCapture();
  return (
    <>
      <button>Outside control</button>
      <div {...capture}>
        <button>Canvas surface</button>
      </div>
      {(['alpha', 'beta'] as const).map((path) => (
        <button
          key={path}
          onClick={(event) =>
            void editor.openEdit({
              setId: 'core',
              tokenId: path === 'alpha' ? ALPHA_ID : BETA_ID,
              path,
              anchor: event.currentTarget.getBoundingClientRect(),
              trigger: event.currentTarget,
            })
          }
        >
          Edit {path}
        </button>
      ))}
      {editor.target && (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          registerFlush={editor.registerFlush}
          onClose={() => void editor.close()}
        />
      )}
    </>
  );
}

describe('token editor overlay interactions', () => {
  it('dismisses new drafts with or without a nested color picker from each outside surface', async () => {
    const onOutsideClick = vi.fn();
    const { user, doc } = await renderWithDoc(
      <OverlayProvider>
        <Editor onOutsideClick={onOutsideClick} />
      </OverlayProvider>,
    );
    const scenarios = [
      { role: 'region', name: 'Outside panel', clicks: 1 },
      { role: 'button', name: 'Canvas surface', clicks: 0 },
      { role: 'button', name: 'Canvas surface', nested: true },
      { role: 'region', name: 'Outside panel', nested: true },
    ] as const;
    const editor = () => screen.queryByRole('dialog', { name: 'New Token' });
    let previousName: HTMLElement | null = null;
    for (const scenario of scenarios) {
      expect(editor()).toBeNull();
      expect(screen.queryByRole('slider', { name: 'Hue' })).toBeNull();
      onOutsideClick.mockClear();
      await user.click(screen.getByRole('button', { name: 'New variable' }));
      const input = await screen.findByLabelText('Name');
      expect(input).not.toBe(previousName);
      await waitFor(() => expect(document.activeElement).toBe(input));
      previousName = input;
      if ('nested' in scenario) {
        await user.click(
          screen.getByRole('button', { name: 'Edit token color' }),
        );
        expect(await screen.findByRole('slider', { name: 'Hue' })).toBeTruthy();
        expect(editor()).toBeTruthy();
      } else {
        await user.type(input, 'pending.color');
      }
      await user.click(
        screen.getByRole(scenario.role, { name: scenario.name }),
      );
      await waitFor(() => expect(editor()).toBeNull());
      expect(screen.queryByRole('slider', { name: 'Hue' })).toBeNull();
      if ('clicks' in scenario)
        expect(onOutsideClick).toHaveBeenCalledTimes(scenario.clicks);
      expect(doc.tokenStore.getSets().size).toBe(0);
    }
  });

  it.each([
    ['Canvas surface', false],
    ['Canvas surface', true],
    ['Outside control', false],
    ['Outside control', true],
  ] as const)(
    'settles a delayed dismiss save from %s before switching targets (failure=%s)',
    async (surface, failure) => {
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const originalCommit = TokenLiveEditSession.prototype.commit;
      const commit = vi
        .spyOn(TokenLiveEditSession.prototype, 'commit')
        .mockImplementation(async function (this: TokenLiveEditSession, label) {
          await gate;
          if (failure) throw new Error('Test commit failure');
          return originalCommit.call(this, label);
        });
      const { user } = await renderWithDoc(
        <OverlayProvider>
          <EditTokens />
        </OverlayProvider>,
        {
          setup(doc) {
            addTestSet(doc.tokenStore, {
              id: 'core',
              name: 'Core',
              tokens: {
                alpha: {
                  id: ALPHA_ID,
                  name: 'alpha',
                  type: 'color',
                  value: { type: 'color', source: '#ff0000' },
                },
                beta: {
                  id: BETA_ID,
                  name: 'beta',
                  type: 'color',
                  value: { type: 'color', source: '#00ff00' },
                },
              },
            });
          },
        },
      );
      await user.click(screen.getByRole('button', { name: 'Edit alpha' }));
      const name = await screen.findByLabelText('Name');
      await waitFor(() => expect(document.activeElement).toBe(name));
      await user.clear(name);
      await user.type(name, 'renamed');
      await user.click(screen.getByRole('button', { name: surface }));
      expect(commit).toHaveBeenCalledTimes(1);
      await user.click(screen.getByRole('button', { name: 'Edit beta' }));
      expect(screen.getByLabelText('Name')).toBe(name);
      await act(async () => {
        release();
        await gate;
      });
      await waitFor(() =>
        expect(screen.getByLabelText('Name')).toHaveProperty(
          'value',
          failure ? 'renamed' : 'beta',
        ),
      );
      if (failure)
        expect(screen.getByText('Could not save Token')).toBeTruthy();
    },
  );

  it('commits the previous edit and switches to a different token without a late close hiding it', async () => {
    const { user } = await renderWithDoc(
      <OverlayProvider>
        <EditTokens />
      </OverlayProvider>,
      {
        setup(doc) {
          addTestSet(doc.tokenStore, {
            id: 'core',
            name: 'Core',
            tokens: {
              alpha: {
                id: ALPHA_ID,
                name: 'alpha',
                type: 'color',
                value: { type: 'color', source: '#ff0000' },
              },
              beta: {
                id: BETA_ID,
                name: 'beta',
                type: 'color',
                value: { type: 'color', source: '#00ff00' },
              },
            },
          });
        },
      },
    );
    await user.click(screen.getByRole('button', { name: 'Edit alpha' }));
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(document.activeElement).toBe(name));
    await user.clear(name);
    await user.type(name, 'renamed');
    await user.click(screen.getByRole('button', { name: 'Edit beta' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Name')).toHaveProperty('value', 'beta'),
    );
    const betaName = screen.getByLabelText('Name');
    await user.click(screen.getByRole('button', { name: 'Edit beta' }));
    expect(screen.getByLabelText('Name')).toBe(betaName);
  });

  it('keeps the draft when the real Add token opener does not receive mouse focus', async () => {
    const { user } = await renderWithDoc(
      <OverlayProvider>
        <NativeLikeEditor />
      </OverlayProvider>,
    );
    const opener = screen.getByRole('button', { name: 'Add token' });
    await user.click(opener);
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(document.activeElement).toBe(name));
    await user.type(name, 'pending.color');
    await user.click(opener);
    expect(screen.getByLabelText('Name')).toBe(name);
    expect(name).toHaveProperty('value', 'pending.color');
  });

  it('keeps the same creation form and draft on another press of its opener', async () => {
    const { user } = await renderWithDoc(
      <OverlayProvider>
        <Editor />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'New variable' }));
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(document.activeElement).toBe(name));
    await user.type(name, 'pending.color');
    await user.click(screen.getByRole('button', { name: 'New variable' }));
    expect(screen.getByLabelText('Name')).toBe(name);
    expect(name).toHaveProperty('value', 'pending.color');
  });
});
