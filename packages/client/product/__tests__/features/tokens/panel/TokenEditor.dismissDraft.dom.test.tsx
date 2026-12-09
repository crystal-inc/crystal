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
  async function open(field: 'Color value' | 'Hex color') {
    onCanvasClick.mockClear();
    expect(screen.queryByRole('dialog', { name: 'Edit Token' })).toBeNull();
    expect(getTestToken(result.doc.tokenStore, 'core', 'color')?.value).toEqual(
      {
        type: 'color',
        source: '#ff0000ff',
      },
    );
    await result.user.click(screen.getByRole('button', { name: 'Edit color' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Name')),
    );
    if (field === 'Hex color')
      await result.user.click(
        screen.getByRole('button', { name: 'Edit token color' }),
      );
    return screen.findByRole('textbox', { name: field });
  }
  return { ...result, open, onCanvasClick };
}

describe('token color drafts on overlay dismissal', () => {
  it('commits each valid draft on dismissal, then undoes the exact authored value', async () => {
    const { user, doc, onCanvasClick, open } = await setup();
    for (const [field, outside] of [
      ['Color value', 'Canvas surface'],
      ['Hex color', 'Canvas surface'],
      ['Hex color', 'Outside control'],
    ] as const) {
      const input = await open(field);
      doc.undo.stopCapturing();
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
    }
  });

  it('discards escaped drafts and an invalid canvas-dismissed draft without history', async () => {
    const { user, doc, open } = await setup();
    for (const field of ['Color value', 'Hex color', 'invalid'] as const) {
      const input = await open(field === 'invalid' ? 'Color value' : field);
      const editor = screen.getByRole('dialog', { name: 'Edit Token' });
      const undoDepth = doc.undo.undoStackLength;
      await user.clear(input);
      await user.type(input, field === 'invalid' ? 'invalid color' : '#112233');
      if (field !== 'invalid') await user.keyboard('{Escape}');
      if (field === 'Hex color') {
        await waitFor(() =>
          expect(
            screen.queryByRole('textbox', { name: 'Hex color' }),
          ).toBeNull(),
        );
        expect(screen.getByRole('dialog', { name: 'Edit Token' })).toBe(editor);
      }
      if (field !== 'Color value') {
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
    }
  });
});
