import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { cdp, page } from '@vitest/browser/context';
import '@vitest/browser/providers/playwright';
import { expect, it, vi } from 'vitest';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import activityCss from '@/features/editor/ui/agent-chat/AgentChat.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import type { AgentTimelineEventPayload as AgentSessionEventPayload } from '@/features/agent/domain/agentTimeline';
import {
  AgentChat,
  type AgentChatContextValue,
} from '@/features/editor/ui/agent-chat';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';

function conversationValue(
  timeline: typeof EMPTY_AGENT_TIMELINE,
): AgentChatContextValue {
  return {
    state: {
      turns: buildAgentChatView({ timeline, pending: [] }),
      models: [],
      diagnostics: [],
      selectedModelId: '',
      modelLocked: false,
      running: false,
      sending: false,
      draft: '',
      attachments: [],
      notices: [],
      title: null,
      loading: false,
    },
    actions: {
      setDraft: vi.fn(),
      send: vi.fn(async () => true),
      stop: vi.fn(),
      addAttachments: vi.fn(async () => {}),
      addPickedFiles: vi.fn(),
      syncDraftAttachments: vi.fn(),
      attachLink: vi.fn(),
      removeAttachment: vi.fn(),
      undoTurn: vi.fn(async () => {}),
      retryConnection: vi.fn(),
      retryTurn: vi.fn(async () => true),
      selectModel: vi.fn(),
      selectLayers: vi.fn(),
      zoomToFrame: vi.fn(),
      reloadModels: vi.fn(),
      dismissNotice: vi.fn(),
    },
    meta: {
      sessionId: 's1',
      retryableTurnId: null,
      undoableTurnIds: new Set(),
      renderLookImage: (ref) => ref,
    },
  };
}

it('keeps connectors out of chat messages and bounds tool histories without collapsing live work', async () => {
  await page.viewport(700, 900);
  const sources: Record<string, string> = {
    tailwindcss: tailwindCss,
    './theme.css': themeCss,
    './preflight.css': preflightCss,
    './utilities.css': utilitiesCss,
  };
  const compiler = await compile(appCss, {
    loadStylesheet: async (id) => {
      const content = sources[id];
      if (!content) throw new Error(`Unexpected stylesheet ${id}`);
      return { path: id, base: '', content };
    },
  });
  const styles = document.createElement('style');
  document.head.append(styles);
  const dark = document.documentElement.classList.contains('dark');
  document.documentElement.classList.add('dark');
  const host = document.createElement('div');
  host.style.cssText = 'width:340px;background:#111;padding:16px';
  document.body.append(host);
  const root = createRoot(host);
  let timeline = EMPTY_AGENT_TIMELINE;
  let seq = 0;
  const append = (...payloads: AgentSessionEventPayload[]) => {
    timeline = foldAgentEvents(
      timeline,
      payloads.map((payload) => ({
        seq: ++seq,
        turnId: 't1',
        sessionPath: [],
        createdAt: '2026-10-27T10:00:00.000Z',
        payload,
      })),
    );
  };
  const render = () => {
    const value = conversationValue(timeline);
    const props = { value, children: createElement(AgentChat.Timeline) };
    flushSync(() => root.render(createElement(AgentChat.Provider, props)));
    styles.textContent = compiler.build(
      [...host.querySelectorAll('[class]')].flatMap((el) => [...el.classList]),
    );
  };
  const paragraph = (text: string) => {
    const result = [...host.querySelectorAll('p')].find(
      (el) => el.textContent === text,
    );
    if (!result) throw new Error(`Missing paragraph ${text}`);
    return result;
  };
  try {
    append(
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Count for me',
        attachmentIds: [],
      },
      { kind: 'turn.started', ordinal: 1 },
      { kind: 'message.completed', step: 0, text: 'First response\n1\n2\n3' },
      ...Array.from({ length: 12 }, (_, index): AgentSessionEventPayload[] => [
        {
          kind: 'tool.started',
          step: 1,
          toolCallId: `read-${index}`,
          // Mixed work keeps the enclosing activity group after identical tools are grouped.
          name: index % 2 === 0 ? 'read' : 'guide',
          subject: null,
          count: 0,
        },
        {
          kind: 'tool.completed',
          toolCallId: `read-${index}`,
          name: index % 2 === 0 ? 'read' : 'guide',
          subject: null,
          count: 0,
          changedIds: [],
          lint: null,
        },
      ]).flat(),
      {
        kind: 'message.received',
        messageId: 'm1',
        text: 'Please stop counting now',
        attachmentIds: [],
      },
      { kind: 'message.delta', step: 1, attempt: 1, delta: 'Final response' },
    );
    render();
    const liveTextLeft = paragraph(
      'First response\n1\n2\n3',
    ).getBoundingClientRect().left;
    const bubble = paragraph('Please stop counting now').parentElement!;
    expect(bubble.closest('details')).toBeNull();
    expect(getComputedStyle(bubble, '::before').content).toBe('none');
    const liveWork = host.querySelector('[aria-label="Agent activity"]')!;
    expect(liveWork.tagName).toBe('DIV');
    const liveGroup = host.querySelector<HTMLDetailsElement>(
      '[aria-label="Work between messages"]',
    )!;
    expect(liveGroup.open).toBe(false);
    append(
      { kind: 'message.completed', step: 1, text: 'Final response' },
      { kind: 'turn.completed' },
    );
    render();
    const history = host.querySelector<HTMLDetailsElement>(
      'details[aria-label="Agent activity"]',
    )!;
    expect(history.open).toBe(false);
    await page.getByText('Worked for', { exact: true }).click();
    expect(history.open).toBe(true);
    const archived = paragraph('First response\n1\n2\n3');
    const archivedBubble = paragraph('Please stop counting now').parentElement!;
    expect(archived.closest('details')).toBe(history);
    expect(archivedBubble.closest('details')).toBe(history);
    // A timeline connector must never be drawn inside the user bubble.
    expect(getComputedStyle(archivedBubble, '::before').content).toBe('none');
    expect(archived.getBoundingClientRect().left).toBe(liveTextLeft);
    const group = history.querySelector<HTMLDetailsElement>(
      '[aria-label="Work between messages"]',
    )!;
    flushSync(() => {
      group.open = true;
    });
    await expect.poll(() => group.open).toBe(true);
    const list = group.querySelector<HTMLElement>(
      '.agent-chat-activity-viewport',
    )!;
    expect(getComputedStyle(list).overflowY).toBe('auto');
    expect(list.getBoundingClientRect().height).toBeLessThanOrEqual(200);
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    list.scrollTop = list.scrollHeight;
    expect(list.scrollTop).toBeGreaterThan(0);
    expect(
      list.firstElementChild!.lastElementChild!.getBoundingClientRect().bottom,
    ).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1);
    await expect.poll(() => getComputedStyle(list).paddingBottom).toBe('16px');
    expect(getComputedStyle(list).maskImage).not.toBe('none');
    const row = list.firstElementChild!.firstElementChild!;
    const connector = getComputedStyle(row, '::before');
    expect(connector.content).toBe('""');
    expect(
      row.getBoundingClientRect().left + parseFloat(connector.left),
    ).toBeLessThan(archivedBubble.getBoundingClientRect().left);
    // The final response stays outside the completed work, at the existing text inset.
    expect(paragraph('Final response').closest('details')).toBeNull();
    expect(paragraph('Final response').getBoundingClientRect().left).toBe(
      liveTextLeft,
    );
    await page.screenshot({ path: '/tmp/crystal-chat-history-layout.png' });
    timeline = EMPTY_AGENT_TIMELINE;
    append(
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Short history',
        attachmentIds: [],
      },
      { kind: 'turn.started', ordinal: 1 },
      {
        kind: 'tool.completed',
        toolCallId: 'read-0',
        name: 'read',
        subject: null,
        count: 0,
        changedIds: [],
        lint: null,
      },
      { kind: 'message.completed', step: 1, text: 'Done.' },
      { kind: 'turn.completed' },
    );
    render();
    await expect.poll(() => getComputedStyle(list).paddingBottom).toBe('0px');
    expect(getComputedStyle(list).maskImage).toBe('none');
    expect(list.hasAttribute('data-overflowing')).toBe(false);
    expect(list.scrollHeight).toBe(list.clientHeight);
    timeline = EMPTY_AGENT_TIMELINE;
    append(
      { kind: 'turn.started', ordinal: 1 },
      {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'preview',
        name: 'look',
        subject: null,
        count: 0,
      },
      {
        kind: 'artifact.available',
        toolCallId: 'preview',
        artifact: {
          kind: 'image',
          id: 'preview',
          assetRef: `sha256:${'a'.repeat(64)}`,
          references: [],
        },
      },
      {
        kind: 'tool.completed',
        toolCallId: 'preview',
        name: 'look',
        subject: null,
        count: 0,
        changedIds: [],
        lint: null,
      },
    );
    render();
    const imageRow = host.querySelector<HTMLDetailsElement>(
      '[aria-label="Viewed an image"]',
    )!;
    const summary = imageRow.querySelector('summary')!;
    const imageLabel = [...summary.querySelectorAll('span')].find(
      (span) => span.textContent === 'Viewed an image',
    )!;
    const thinking = host.querySelector<HTMLElement>(
      '[aria-label="Current activity"]',
    )!;
    expect(imageLabel.getBoundingClientRect().left).toBe(
      thinking.getBoundingClientRect().left,
    );
    expect(getComputedStyle(summary).lineHeight).toBe(
      getComputedStyle(thinking).lineHeight,
    );
    const chevron = summary.querySelector('svg')!;
    expect(
      chevron.getBoundingClientRect().left -
        imageLabel.getBoundingClientRect().right,
    ).toBeLessThanOrEqual(8);
    expect(summary.querySelector('[class*="absolute"]')).toBeNull();
    await page.getByText('Viewed an image', { exact: true }).click();
    expect(imageRow.open).toBe(true);
    expect(imageRow.textContent).toContain(`sha256:${'a'.repeat(64)}`);
  } finally {
    root.unmount();
    host.remove();
    styles.remove();
    if (!dark) document.documentElement.classList.remove('dark');
  }
});

it('shares Thinking shimmer with only the current tool and stops it in history and reduced motion', async () => {
  const session = cdp();
  const motion = (value: 'reduce' | 'no-preference') =>
    session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value }],
    });
  await motion('no-preference');
  const styles = document.createElement('style');
  styles.textContent = activityCss;
  document.head.append(styles);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let timeline = EMPTY_AGENT_TIMELINE;
  let seq = 0;
  const append = (...payloads: AgentSessionEventPayload[]) => {
    timeline = foldAgentEvents(
      timeline,
      payloads.map((payload) => ({
        seq: ++seq,
        turnId: 'native',
        sessionPath: [],
        createdAt: '2026-10-27T10:00:00.000Z',
        payload,
      })),
    );
    const props = {
      value: conversationValue(timeline),
      children: createElement(AgentChat.Timeline),
    };
    flushSync(() => root.render(createElement(AgentChat.Provider, props)));
  };
  const current = () =>
    host.querySelector<HTMLElement>('[aria-label="Current activity"]')!;
  const animation = (element: Element) => {
    const css = getComputedStyle(element);
    return [
      css.animationName,
      css.animationDuration,
      css.animationIterationCount,
    ];
  };
  try {
    append({ kind: 'turn.started', ordinal: 1 });
    const thinking = animation(current());
    expect(thinking).toEqual(['agent-chat-current-shine', '2.6s', 'infinite']);
    append({
      kind: 'tool.started',
      step: 0,
      toolCallId: 'command',
      name: 'native:codex:exec_command',
      subject: null,
      count: 0,
    });
    expect(current().textContent).toBe('Running command');
    expect(host.textContent).not.toContain('Thinking');
    expect(
      host.querySelectorAll('[aria-label="Current activity"]'),
    ).toHaveLength(1);
    expect(animation(current())).toEqual(thinking);
    await page.getByRole('status', { name: 'Current activity' }).click();
    const toolLabel = host.querySelector(
      '[aria-label="Running command"] .agent-chat-current-label',
    )!;
    expect(animation(toolLabel)).toEqual(thinking);
    await page.getByRole('status', { name: 'Current activity' }).click();
    await motion('reduce');
    expect(getComputedStyle(current()).animationName).toBe('none');
    expect(getComputedStyle(toolLabel).animationName).toBe('none');
    await motion('no-preference');
    append({
      kind: 'tool.completed',
      toolCallId: 'command',
      name: 'native:codex:exec_command',
      subject: null,
      count: 0,
      changedIds: [],
      lint: null,
    });
    expect(current().textContent).toBe('Ran command');
    const finishedLabel = host.querySelector(
      '[aria-label="Ran command"] .truncate',
    )!;
    expect(getComputedStyle(finishedLabel).animationName).toBe('none');
    append({
      kind: 'message.delta',
      step: 1,
      attempt: 1,
      delta: 'The command finished.',
    });
    expect(current().textContent).toBe('Thinking…');
    expect(animation(current())).toEqual(thinking);
    expect(host.textContent).toContain('The command finished.');
    append({ kind: 'turn.completed' });
    expect(host.querySelector('.agent-chat-current-label')).toBeNull();
    const archivedLabel = host.querySelector(
      '[aria-label="Ran command"] .truncate',
    )!;
    expect(getComputedStyle(archivedLabel).animationName).toBe('none');
  } finally {
    await motion('no-preference');
    root.unmount();
    host.remove();
    styles.remove();
  }
});

it('keeps a live reply reveal within its original duration when completion moves it out of work', async () => {
  const session = cdp();
  await session.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  const host = document.createElement('div');
  document.body.append(host);
  let root = createRoot(host);
  let timeline = EMPTY_AGENT_TIMELINE;
  let seq = 0;
  const append = (...payloads: AgentSessionEventPayload[]) => {
    timeline = foldAgentEvents(
      timeline,
      payloads.map((payload) => ({
        seq: ++seq,
        turnId: 'reveal',
        sessionPath: [],
        createdAt: '2026-10-27T10:00:00.000Z',
        payload,
      })),
    );
  };
  const render = () => {
    const props = {
      value: conversationValue(timeline),
      children: createElement(AgentChat.Timeline),
    };
    flushSync(() => root.render(createElement(AgentChat.Provider, props)));
  };
  try {
    append(
      { kind: 'turn.queued', ordinal: 1, text: 'Write', attachmentIds: [] },
      { kind: 'turn.started', ordinal: 1 },
    );
    render();
    append({
      kind: 'message.delta',
      step: 0,
      attempt: 1,
      delta: 'Hello friend',
    });
    render();
    const firstTail = host.querySelector('[data-ai-chat-tail]')!;
    expect(getComputedStyle(firstTail).animationDuration).toBe('0.28s');
    expect(host.querySelector('.markdown-content')?.textContent).toBe(
      'Hello friend',
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    append(
      { kind: 'message.completed', step: 0, text: 'Hello friend' },
      { kind: 'turn.completed' },
    );
    render();
    const finalTail = host.querySelector('[data-ai-chat-tail]')!;
    expect(finalTail).not.toBe(firstTail);
    const delay = Number.parseFloat(getComputedStyle(finalTail).animationDelay);
    expect(delay).toBeLessThanOrEqual(-0.08);
    expect(getComputedStyle(finalTail).animationDuration).toBe('0.28s');
    await Promise.all(
      finalTail.getAnimations().map((animation) => animation.finished),
    );
    expect(getComputedStyle(finalTail).opacity).toBe('1');
    root.unmount();
    root = createRoot(host);
    render();
    expect(host.querySelector('[data-sd-animate]')).toBeNull();
    expect(host.querySelector('.markdown-content')?.textContent).toBe(
      'Hello friend',
    );
  } finally {
    root.unmount();
    host.remove();
    await session.send('Emulation.setEmulatedMedia', { features: [] });
  }
});
