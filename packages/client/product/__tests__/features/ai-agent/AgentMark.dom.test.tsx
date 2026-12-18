import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AgentMark } from '@/features/ai-agent/ui/AgentMark';

afterEach(cleanup);

const ANTHROPIC_PATH_START = 'M17.3041 3.541h-3.6718';

it('draws Claude with the shared Anthropic mark', () => {
  const { container } = render(
    <AgentMark agentId='claude' displayName='Claude Code' />,
  );
  expect(container.querySelector('path')?.getAttribute('d')).toContain(
    ANTHROPIC_PATH_START,
  );
});

it('draws Codex with the shared OpenAI mark, never the icon url', () => {
  const { container } = render(
    <AgentMark
      agentId='codex'
      displayName='Codex'
      iconUrl='https://cdn.example/codex.svg'
    />,
  );
  expect(container.querySelector('svg')).not.toBeNull();
  expect(container.querySelector('img')).toBeNull();
});

it('shows the first letter of an ACP agent with no icon', () => {
  const { getByText } = render(
    <AgentMark agentId='gemini' displayName='Gemini CLI' />,
  );
  expect(getByText('G')).toBeTruthy();
});

it('upper-cases the first letter by locale', () => {
  const { getByText } = render(
    <AgentMark agentId='x' displayName='ćwiczenia' />,
  );
  expect(getByText('Ć')).toBeTruthy();
});

it('skips a leading symbol and falls back to ? when nothing is a letter', () => {
  const first = render(<AgentMark agentId='a' displayName='-7zip' />);
  expect(first.getByText('7')).toBeTruthy();
  cleanup();
  const none = render(<AgentMark agentId='a' displayName='--' />);
  expect(none.getByText('?')).toBeTruthy();
});

it('keeps the monogram until the icon loads, then displays the same image', () => {
  const url = 'https://cdn.example/gemini.svg';
  const { container, queryByText } = render(
    <AgentMark agentId='gemini' displayName='Gemini CLI' iconUrl={url} />,
  );
  const img = container.querySelector('img');
  expect(img?.getAttribute('src')).toBe(url);
  expect(img?.getAttribute('alt')).toBe('');
  expect(img?.getAttribute('loading')).toBe('eager');
  expect(queryByText('G')).not.toBeNull();
  expect(img?.className).toContain('opacity-0');

  fireEvent.load(img!);

  expect(queryByText('G')).toBeNull();
  expect(container.querySelector('img')).toBe(img);
  expect(img?.className).not.toContain('opacity-0');
});

it('keeps the monogram when the icon fails to load', () => {
  const { container, queryByText } = render(
    <AgentMark
      agentId='gemini'
      displayName='Gemini CLI'
      iconUrl='https://cdn.example/gone.svg'
    />,
  );
  fireEvent.error(container.querySelector('img')!);
  expect(queryByText('G')).not.toBeNull();
  expect(container.querySelector('img')).toBeNull();
});

it('starts again when the icon url changes', () => {
  const { container, rerender, queryByText } = render(
    <AgentMark agentId='g' displayName='Gemini' iconUrl='a.svg' />,
  );
  fireEvent.load(container.querySelector('img')!);
  rerender(<AgentMark agentId='g' displayName='Gemini' iconUrl='b.svg' />);
  expect(queryByText('G')).not.toBeNull();
});

it('draws a decorative 16 px mark without an icon background', () => {
  const { container } = render(
    <AgentMark agentId='claude' displayName='Claude' />,
  );
  const mark = container.querySelector('svg')?.parentElement;
  expect(mark?.getAttribute('aria-hidden')).toBe('true');
  expect(mark?.classList.contains('size-4')).toBe(true);
  expect(mark?.className).not.toContain('bg-');
});
