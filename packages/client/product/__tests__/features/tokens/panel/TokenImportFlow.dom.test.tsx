import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { serializeTokenStore } from '@repo/engine/tokens';
import { clearAllToasts, getToastsSnapshot } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceDoc } from '@repo/workspace';
import { TokensTitlebarActions } from '@/features/tokens/panel';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';
import { pickFiles as hostPickFiles } from '../../../_setup/clientHost';

function pick(json: unknown, name: string) {
  const file = new File([JSON.stringify(json)], name, { type: 'application/json' });
  hostPickFiles.mockResolvedValueOnce({
    status: 'selected',
    files: [{ name: file.name, size: file.size, mediaType: file.type, toFile: async () => file }],
  });
}

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: { ink: { name: 'ink', type: 'color', value: { type: 'color', source: '#111318ff' } } },
  });
}

const DTCG = { color: { $type: 'color', primary: { $value: '#ff0000' }, secondary: { $value: '#00ff00' } } };

async function startImport() {
  const handle = await renderWithDoc(<TokensTitlebarActions onPinToCanvas={() => {}} />, { setup: seed });
  await handle.user.click(screen.getByRole('button', { name: 'More token options' }));
  await handle.user.click(screen.getByRole('menuitem', { name: 'Import' }));
  return handle;
}

afterEach(() => {
  cleanup();
  clearAllToasts();
});

describe('Token import — preview, merge or replace', () => {
  it('previews a DTCG file and merges it beside the existing Sets', async () => {
    pick(DTCG, 'brand.tokens.json');
    const { user, doc } = await startImport();
    const dialog = await screen.findByRole('dialog', { name: 'Import tokens' });
    expect(within(dialog).getByText('+2 tokens, 1 set, 0 theme groups')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(doc.tokenStore.getSetOrder()).toHaveLength(2));
    expect([...doc.tokenStore.getSets().values()].map((set) => set.name)).toEqual(['Core', 'brand']);
    expect(getToastsSnapshot().at(-1)?.message).toContain('Imported');
  });

  it('replaces the store when asked to', async () => {
    pick(DTCG, 'brand.tokens.json');
    const { user, doc } = await startImport();
    const dialog = await screen.findByRole('dialog', { name: 'Import tokens' });
    await user.click(within(dialog).getByRole('button', { name: 'Replace' }));
    await waitFor(() =>
      expect([...doc.tokenStore.getSets().values()].map((set) => set.name)).toEqual(['brand']),
    );
  });

  it('refuses to merge a native file whose ids already exist, but can replace', async () => {
    const { user, doc } = await renderWithDoc(<TokensTitlebarActions onPinToCanvas={() => {}} />, { setup: seed });
    pick(serializeTokenStore(doc.tokenStore), 'tokens.crystal.json');
    await user.click(screen.getByRole('button', { name: 'More token options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import tokens' });
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(true);
    expect(within(dialog).getByText(/Cannot merge/)).toBeTruthy();
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Replace' }).disabled).toBe(false);
  });

  it('disables Replace, saying why, when a node Theme override would dangle', async () => {
    pick(DTCG, 'brand.tokens.json');
    const { user, doc } = await renderWithDoc(<TokensTitlebarActions onPinToCanvas={() => {}} />, {
      setup: (workspace) => {
        seed(workspace);
        workspace.getPages()[0]!.sceneGraph.addNode(
          createTestNode('rect', { themeOverrides: { overrides: { density: 'compact' } } }),
        );
      },
    });
    await user.click(screen.getByRole('button', { name: 'More token options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import tokens' });
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Replace' }).disabled).toBe(true);
    expect(within(dialog).getByText(/Cannot replace: .*would dangle after replace/)).toBeTruthy();
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(false);
    expect(doc.tokenStore.getSetOrder()).toEqual(['core']);
  });

  it('cancelling writes nothing', async () => {
    pick(DTCG, 'brand.tokens.json');
    const { user, doc } = await startImport();
    const dialog = await screen.findByRole('dialog', { name: 'Import tokens' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(doc.tokenStore.getSetOrder()).toEqual(['core']);
  });
});
