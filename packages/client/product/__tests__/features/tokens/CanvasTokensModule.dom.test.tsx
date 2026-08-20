import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';

import { CanvasTokensModule } from '@/features/tokens/canvas/components/CanvasTokensModule';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, setTestToken } from '../../_tokenTestUtils';

/**
 * Three Sets, one per status. The module exists to APPLY, so what it may show
 * is what a property picker may take — which is the enabled Sets alone. A
 * `reference-only` Set lends its Tokens to other Tokens' references and to
 * nothing else, and a disabled one lends them to nothing at all.
 */
function seedThreeStatuses(doc: WorkspaceDoc): void {
  addTestSet(doc.tokenStore, { id: 'on', name: 'On', tokens: {} });
  addTestSet(doc.tokenStore, { id: 'ref', name: 'Ref', tokens: {} });
  addTestSet(doc.tokenStore, { id: 'off', name: 'Off', tokens: {} });

  setTestToken(doc.tokenStore, 'on', 'brand.primary', {
    name: 'brand.primary',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestToken(doc.tokenStore, 'ref', 'internal.scale', {
    name: 'internal.scale',
    type: 'number',
    value: { type: 'number', source: '4' },
  });
  setTestToken(doc.tokenStore, 'off', 'legacy.gap', {
    name: 'legacy.gap',
    type: 'spacing',
    value: { type: 'spacing', source: '8' },
  });

  doc.tokenStore.setTokenSetStatus('on', 'enabled');
  doc.tokenStore.setTokenSetStatus('ref', 'reference-only');
  doc.tokenStore.setTokenSetStatus('off', 'disabled');
}

describe('Canvas Tokens module', () => {
  afterEach(cleanup);

  it('shows what can be applied, and only that', async () => {
    await renderWithDoc(<CanvasTokensModule maxHeight={280} minHeight={160} onDismiss={() => {}} />, {
      setup: seedThreeStatuses,
    });

    expect(screen.getByRole('button', { name: /primary/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /scale/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /gap/ })).toBeNull();
  });

  it('names only the types it actually holds', async () => {
    await renderWithDoc(<CanvasTokensModule maxHeight={280} minHeight={160} onDismiss={() => {}} />, {
      setup: seedThreeStatuses,
    });

    // The panel shows every registry type so a designer can discover what is
    // makeable; nothing is makeable here, so an empty type answers nothing.
    expect(screen.getByRole('button', { name: /^Color/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Opacity/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Typography/ })).toBeNull();
  });

  it('offers no way to author from beside the canvas', async () => {
    await renderWithDoc(<CanvasTokensModule maxHeight={280} minHeight={160} onDismiss={() => {}} />, {
      setup: seedThreeStatuses,
    });

    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
  });

  it('says so plainly when the enabled Sets hold nothing', async () => {
    await renderWithDoc(<CanvasTokensModule maxHeight={280} minHeight={160} onDismiss={() => {}} />);

    expect(screen.getByText('No Tokens in the enabled Sets')).toBeTruthy();
  });

  it('offers its own way out, since nothing else here closes it', async () => {
    let dismissed = false;
    const { user } = await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280} minHeight={160}
        onDismiss={() => {
          dismissed = true;
        }}
      />,
      { setup: seedThreeStatuses },
    );

    await user.click(
      screen.getByRole('button', { name: 'Hide Tokens from the canvas' }),
    );

    expect(dismissed).toBe(true);
  });

  it('opens the same Themes and Sets controls the panel uses', async () => {
    const { user } = await renderWithDoc(
      <CanvasTokensModule maxHeight={280} minHeight={160} onDismiss={() => {}} />,
      { setup: seedThreeStatuses },
    );

    // Closed until asked for: what is active decides what this list contains,
    // but it is not what a designer came here to read.
    expect(screen.queryByRole('combobox', { name: 'Active themes' })).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Themes and Token Sets' }),
    );

    // The panel's own controls, not read-only copies — a Set's status is what
    // decides whether its Tokens are in the list behind this.
    expect(
      await screen.findByRole('combobox', { name: 'Active themes' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Token sets' })).toBeTruthy();
  });

  it('closes those controls with a click anywhere else', async () => {
    const { user } = await renderWithDoc(
      <CanvasTokensModule maxHeight={280} minHeight={160} onDismiss={() => {}} />,
      { setup: seedThreeStatuses },
    );

    await user.click(
      screen.getByRole('button', { name: 'Themes and Token Sets' }),
    );
    await screen.findByRole('combobox', { name: 'Active themes' });

    await user.click(document.body);

    await waitFor(() =>
      expect(
        screen.queryByRole('combobox', { name: 'Active themes' }),
      ).toBeNull(),
    );
  });
});
