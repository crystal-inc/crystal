import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import {
  OverlayProvider,
  useOverlayDismissCapture,
} from '@repo/ui-kit/overlays';
import { parseTokenId } from '@repo/engine/tokens';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { useTokenEditor } from '@/features/tokens/panel/editor/useTokenEditor';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet, getTestToken } from '../../../_tokenTestUtils';

afterEach(cleanup);
const TOKEN_ID = parseTokenId('dismiss-color');
function Editor({ onCanvasClick }: { onCanvasClick: () => void }) {
  const editor = useTokenEditor();
  const capture = useOverlayDismissCapture();
  return (
    <>
      <button
        onClick={(event) =>
          void editor.openEdit({
            setId: 'core',
            tokenId: TOKEN_ID,
            path: 'color',
            anchor: event.currentTarget.getBoundingClientRect(),
            trigger: event.currentTarget,
          })
        }
      >
        Edit color
      </button>
      <button>Outside control</button>
      <div {...capture}>
        <button onClick={onCanvasClick}>Canvas surface</button>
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

async function setup() {
  const onCanvasClick = vi.fn();
  const result = await renderWithDoc(
    <OverlayProvider>
      <Editor onCanvasClick={onCanvasClick} />
    </OverlayProvider>,
    {
      setup(doc) {
        addTestSet(doc.tokenStore, {
          id: 'core',
          name: 'Core',
          tokens: {
            color: {
              id: TOKEN_ID,
              name: 'color',
              type: 'color',
              value: { type: 'color', source: '#ff0000ff' },
            },
          },
        });
      },
    },
  );
  await result.user.click(screen.getByRole('button', { name: 'Edit color' }));
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText('Name')),
  );
  return { ...result, onCanvasClick };
}

describe('token color drafts on overlay dismissal', () => {
  it.each([
    ['Color value', 'Canvas surface'],
    ['Hex color', 'Canvas surface'],
    ['Hex color', 'Outside control'],
  ] as const)(
    'commits a valid %s draft before dismissal through %s',
    async (field, outside) => {
      const { user, doc, onCanvasClick } = await setup();
      if (field === 'Hex color')
        await user.click(
          screen.getByRole('button', { name: 'Edit token color' }),
        );
      const input = await screen.findByRole('textbox', { name: field });
      await user.clear(input);
      await user.type(input, '#112233');
      await user.click(screen.getByRole('button', { name: outside }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Edit Token' })).toBeNull(),
      );
      expect(getTestToken(doc.tokenStore, 'core', 'color')?.value).toEqual({
        type: 'color',
        source: '#112233ff',
      });
      if (outside === 'Canvas surface') {
        expect(onCanvasClick).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: outside }));
        expect(onCanvasClick).toHaveBeenCalledTimes(1);
      }
      await act(async () => {
        await doc.undo.undoAsync();
      });
      expect(getTestToken(doc.tokenStore, 'core', 'color')?.value).toEqual({
        type: 'color',
        source: '#ff0000ff',
      });
    },
  );
  it.each(['Color value', 'Hex color'] as const)(
    'Escape discards the pending %s draft',
    async (field) => {
      const { user, doc } = await setup();
      const undoDepth = doc.undo.undoStackLength;
      if (field === 'Hex color')
        await user.click(
          screen.getByRole('button', { name: 'Edit token color' }),
        );
      const input = await screen.findByRole('textbox', { name: field });
      await user.clear(input);
      await user.type(input, '#112233');
      await user.keyboard('{Escape}');
      if (field === 'Hex color') {
        expect(screen.getByRole('dialog', { name: 'Edit Token' })).toBeTruthy();
        await user.click(
          screen.getByRole('button', { name: 'Canvas surface' }),
        );
      }
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Edit Token' })).toBeNull(),
      );
      expect(getTestToken(doc.tokenStore, 'core', 'color')?.value).toEqual({
        type: 'color',
        source: '#ff0000ff',
      });
      expect(doc.undo.undoStackLength).toBe(undoDepth);
    },
  );

  it('discards an invalid color draft on canvas dismissal', async () => {
    const { user, doc } = await setup();
    const undoDepth = doc.undo.undoStackLength;
    const input = screen.getByRole('textbox', { name: 'Color value' });
    await user.clear(input);
    await user.type(input, 'invalid color');
    await user.click(screen.getByRole('button', { name: 'Canvas surface' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit Token' })).toBeNull(),
    );
    expect(getTestToken(doc.tokenStore, 'core', 'color')?.value).toEqual({
      type: 'color',
      source: '#ff0000ff',
    });
    expect(doc.undo.undoStackLength).toBe(undoDepth);
  });
});
