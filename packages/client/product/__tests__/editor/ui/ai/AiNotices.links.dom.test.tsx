import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AiNotices } from '@/features/editor/ui/ai/AiNotices';
import { AgentUserMessageText } from '@/features/editor/ui/agent-chat/AgentUserMessageText';

afterEach(cleanup);

it('makes provider error URLs clickable without changing their text', () => {
  const message =
    'Limit reached. See https://claude.ai/settings/usage?from=chat&tab=limits.';
  const view = render(
    <AiNotices
      scope='chat'
      notices={[{ id: 'provider', severity: 'error', message }]}
    />,
  );
  const link = screen.getByRole('link', {
    name: 'https://claude.ai/settings/usage?from=chat&tab=limits',
  });
  expect(link.getAttribute('href')).toBe(
    'https://claude.ai/settings/usage?from=chat&tab=limits',
  );
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(link.getAttribute('data-link-target')).toBe('external');
  expect(view.container.textContent).toBe(message);
});

it('keeps non-error notice links on the existing navigation policy', () => {
  render(<AiNotices scope='chat' notices={[{ id: 'info', severity: 'info', message: 'See https://example.com/help.' }]} />);
  expect(screen.getByRole('link').hasAttribute('data-link-target')).toBe(false);
});

it('makes URLs clickable in user messages while preserving literal text', () => {
  const text =
    'Sprawdź **to**: https://example.com/a_(b).\nOraz www.example.org/help.';
  const view = render(<AgentUserMessageText text={text} />);
  expect(
    screen
      .getByRole('link', { name: 'https://example.com/a_(b)' })
      .getAttribute('href'),
  ).toBe('https://example.com/a_(b)');
  expect(
    screen
      .getByRole('link', { name: 'www.example.org/help' })
      .getAttribute('href'),
  ).toBe('http://www.example.org/help');
  expect(view.container.textContent).toBe(text);
  expect(view.container.querySelector('strong')).toBeNull();
});
