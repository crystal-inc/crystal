import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AgentMark } from '@/features/ai-agent/ui/AgentMark';

afterEach(cleanup);

const ANTHROPIC_PATH_START = 'M17.3041 3.541h-3.6718';

it('draws Claude with the shared Anthropic mark', () => {
  const { container } = render(
    <AgentMark agentId='claude' displayName='Claude Code' size='row' />,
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
      size='row'
    />,
  );
  expect(container.querySelector('svg')).not.toBeNull();
  expect(container.querySelector('img')).toBeNull();
});

it('shows the first letter of an ACP agent with no icon', () => {
  const { getByText } = render(
    <AgentMark agentId='gemini' displayName='Gemini CLI' size='row' />,
  );
  expect(getByText('G')).toBeTruthy();
});

it('upper-cases the first letter by locale', () => {
  const { getByText } = render(
    <AgentMark agentId='x' displayName='ćwiczenia' size='row' />,
  );
  expect(getByText('Ć')).toBeTruthy();
});

it('skips a leading symbol and falls back to ? when nothing is a letter', () => {
  const first = render(
    <AgentMark agentId='a' displayName='-7zip' size='row' />,
  );
  expect(first.getByText('7')).toBeTruthy();
  cleanup();
  const none = render(<AgentMark agentId='a' displayName='--' size='row' />);
  expect(none.getByText('?')).toBeTruthy();
});

it('keeps the monogram until the icon loads, then masks the icon', () => {
  const url = 'https://cdn.example/gemini.svg';
  const { container, queryByText } = render(
    <AgentMark
      agentId='gemini'
      displayName='Gemini CLI'
      iconUrl={url}
      size='row'
    />,
  );
  const img = container.querySelector('img');
  expect(img?.getAttribute('src')).toBe(url);
  expect(img?.getAttribute('alt')).toBe('');
  expect(queryByText('G')).not.toBeNull();
  expect(container.querySelector('[data-agent-logo]')).toBeNull();

  fireEvent.load(img!);

  expect(queryByText('G')).toBeNull();
  const logo = container.querySelector<HTMLElement>('[data-agent-logo]');
  expect(logo?.style.maskImage).toContain(url);
  expect(logo?.className).toContain('bg-current');
});

it('keeps the monogram when the icon fails to load', () => {
  const { container, queryByText } = render(
    <AgentMark
      agentId='gemini'
      displayName='Gemini CLI'
      iconUrl='https://cdn.example/gone.svg'
      size='rail'
    />,
  );
  fireEvent.error(container.querySelector('img')!);
  expect(queryByText('G')).not.toBeNull();
  expect(container.querySelector('[data-agent-logo]')).toBeNull();
});

it('starts again when the icon url changes', () => {
  const { container, rerender, queryByText } = render(
    <AgentMark agentId='g' displayName='Gemini' iconUrl='a.svg' size='row' />,
  );
  fireEvent.load(container.querySelector('img')!);
  rerender(
    <AgentMark agentId='g' displayName='Gemini' iconUrl='b.svg' size='row' />,
  );
  expect(queryByText('G')).not.toBeNull();
});

it('sizes the rail tile 36 px with a 20 px logo and the row on the AppMark well', () => {
  const rail = render(
    <AgentMark agentId='claude' displayName='Claude' size='rail' />,
  );
  const railTile = rail.container.firstElementChild as HTMLElement;
  expect(railTile.className).toContain('size-9');
  expect(railTile.className).toContain('rounded-[8px]');
  expect(rail.container.querySelector('svg')?.getAttribute('class')).toContain(
    'size-5',
  );
  cleanup();
  const row = render(
    <AgentMark agentId='claude' displayName='Claude' size='row' />,
  );
  const rowTile = row.container.firstElementChild as HTMLElement;
  expect(rowTile.className).toContain('size-7');
  expect(rowTile.className).toContain('bg-[var(--dashboard-well)]');
  expect(row.container.querySelector('svg')?.getAttribute('class')).toContain(
    'size-4',
  );
});
