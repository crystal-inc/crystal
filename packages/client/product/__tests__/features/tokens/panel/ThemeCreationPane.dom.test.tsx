import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import { ThemeCreationPane } from '@/features/tokens/panel/management/ThemeCreationPane';
import { renderWithDoc } from '../../../_test-utils';

afterEach(cleanup);

it('describes a refused theme name without broadcasting its field error', async () => {
  const { user } = await renderWithDoc(
    <ThemeCreationPane
      groupId={UNGROUPED_TOKEN_THEME_GROUP_ID}
      onCreated={() => undefined}
      onCancel={() => undefined}
    />,
  );
  const field = screen.getByRole('textbox', { name: 'New theme name' });
  await user.click(screen.getByRole('button', { name: 'Create theme' }));
  expect(field.getAttribute('aria-invalid')).toBe('true');
  const message = document.getElementById(
    field.getAttribute('aria-describedby')!,
  );
  expect(message?.textContent).toBeTruthy();
  expect(message?.getAttribute('aria-live')).toBe('off');
  expect(screen.queryByRole('alert')).toBeNull();
});
