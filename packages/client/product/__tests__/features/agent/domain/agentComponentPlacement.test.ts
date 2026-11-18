import { describe, expect, it } from 'vitest';
import { placeAgentComponents } from '@/features/agent/domain/agentComponentPlacement';
import type { AgentChatItemView } from '@/features/agent/domain/agentChatView';

type Component = Extract<AgentChatItemView, { kind: 'ui' }>;
const card: Component = {
  kind: 'ui',
  key: 'ui:one',
  seq: 2,
  artifact: {
    kind: 'ui',
    component: 'action-card',
    id: 'ui:one',
    title: 'Open preview',
    action: { type: 'open-browser', url: 'https://example.com' },
    references: [],
  },
};
const text = (
  content: string,
  artifactSeq = 5,
): Extract<AgentChatItemView, { kind: 'text' }> => ({
  kind: 'text',
  key: 'text:1',
  text: content,
  streaming: false,
  artifactSeq,
});

describe('component placement', () => {
  it('shows a published component before prose exists', () => {
    expect(placeAgentComponents([card], null)).toEqual({
      components: [card],
      finalMessage: null,
    });
  });
  it.each([
    'Done.',
    '![Open](artifact:ui:missing)',
    '`![Open](artifact:ui:one)`',
    '```md\n![Open](artifact:ui:one)\n```',
    '\\![Open](artifact:ui:one)',
    '![Open](artifact:ui:one',
  ])(
    'retains a standalone component for missing or non-rendered placement: %s',
    (content) => {
      expect(placeAgentComponents([card], text(content)).components).toEqual([
        card,
      ]);
    },
  );
  it('keeps referenced and unreferenced cards in the turn footer', () => {
    const other: Component = {
      ...card,
      key: 'ui:two',
      artifact: { ...card.artifact, id: 'ui:two' },
    };
    const message = text(
      '![One](artifact:ui:one) Before ![Again](artifact:ui:one)',
    );
    expect(placeAgentComponents([card, other], message)).toEqual({
      components: [card, other],
      finalMessage: message,
    });
  });
  it('collects child results once without changing their document payload', () => {
    const child: AgentChatItemView = {
      kind: 'child',
      key: 'child:1',
      label: 'Child',
      status: 'completed',
      statusLabel: null,
      done: true,
      childSessionId: 'child',
      frameId: null,
      brief: null,
      items: [card],
    };
    expect(placeAgentComponents([child], null).components).toEqual([card]);
  });
  it('keeps the project action when the same URL is inspected again', () => {
    const project: Component = {
      ...card,
      artifact: { ...card.artifact, references: ['code-project:project-1'] },
    };
    expect(placeAgentComponents([project, card], null).components).toEqual([
      project,
    ]);
    expect(placeAgentComponents([card, project], null).components).toEqual([
      project,
    ]);
  });
});
