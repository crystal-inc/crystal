import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { agentSignedOutNotice } from '@/features/ai-agent/domain/aiNotices';
import { TerminalFix } from '@/features/ai-agent/ui/TerminalFix';

afterEach(cleanup);

it('reads as the terminal fix’s text, with the command in its chip', () => {
  const { container, getByRole } = render(
    <TerminalFix command='opencode acp --login' />,
  );
  const { detail } = agentSignedOutNotice({
    agentId: 'acp:opencode',
    fix: { kind: 'terminal', command: 'opencode acp --login' },
  });
  expect(detail).toBe('Run opencode acp --login in your terminal.');
  expect(container.textContent).toBe(detail);
  expect(getByRole('button', { name: 'Copy command' })).toBeTruthy();
  expect(container.firstChild?.textContent).toBe('Run ');
  expect(container.lastChild?.textContent).toBe(' in your terminal.');
});
