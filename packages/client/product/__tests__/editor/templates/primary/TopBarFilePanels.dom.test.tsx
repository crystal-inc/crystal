import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { TopBarFilePanels } from '@/features/editor/templates/primary/TopBarFilePanels';
import { renderWithProductData } from '../../../_test-utils';
import { createFakeAgentSessionService } from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from './_workSpaceHarness';

afterEach(cleanup);

it('shows which panel of the file is open, one at a time', async () => {
  const { user } = await renderWithProductData(
    <WorkSpaceHarness>
      <TopBarFilePanels />
    </WorkSpaceHarness>,
    { agentService: createFakeAgentSessionService().service },
  );
  const tokens = screen.getByRole('button', { name: 'Tokens' });
  const components = screen.getByRole('button', { name: 'Components' });
  await user.click(tokens);
  expect(tokens.getAttribute('aria-pressed')).toBe('true');
  await user.click(components);
  expect(tokens.getAttribute('aria-pressed')).toBe('false');
  expect(components.getAttribute('aria-pressed')).toBe('true');
  const code = screen.getByRole('button', { name: 'Code' });
  await user.click(code);
  expect(components.getAttribute('aria-pressed')).toBe('false');
  expect(code.getAttribute('aria-pressed')).toBe('true');
  await user.click(code);
  expect(code.getAttribute('aria-pressed')).toBe('false');
});
