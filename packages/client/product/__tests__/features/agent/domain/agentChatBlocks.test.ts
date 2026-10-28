import { describe, expect, it } from 'vitest';
import {
  buildAgentChatBlocks,
  findAgentChatItem,
} from '@/features/agent/domain/agentChatBlocks';
import type { AgentChatItemView } from '@/features/agent/domain/agentChatView';

const tool = (key: string): Extract<AgentChatItemView, { kind: 'tool' }> => ({
  kind: 'tool',
  key,
  name: 'read',
  label: key,
  statusLabel: 'Done',
  status: 'completed',
  detail: null,
  changedIds: [],
  lookAssetRefs: [],
  photoAttribution: null,
  subagents: [],
});
const text = (key: string): AgentChatItemView => ({
  kind: 'text',
  key,
  text: key,
  streaming: false,
});

describe('agent chat work blocks', () => {
  it('groups consecutive work only between messages, preserving chronology and item identity', () => {
    const items: AgentChatItemView[] = [
      text('intro'),
      tool('read'),
      tool('edit'),
      text('progress'),
      tool('look'),
      {
        kind: 'user-message',
        key: 'steer',
        text: 'Use green',
        attachmentCount: 0,
      },
      tool('retry'),
      text('final'),
    ];
    const blocks = buildAgentChatBlocks(items);
    expect(blocks.map((block) => block.key)).toEqual([
      'intro',
      'work:read',
      'progress',
      'work:look',
      'steer',
      'work:retry',
      'final',
    ]);
    expect(
      blocks.flatMap<AgentChatItemView>((block) =>
        block.kind === 'activity-group' ? block.items : [block],
      ),
    ).toEqual(items);
    expect(blocks[0]).toBe(items[0]);
    expect(blocks[1]).toMatchObject({ items: [items[1], items[2]] });
    expect(blocks[2]).toBe(items[3]);
  });

  it('keeps the disclosure identity when a tool completes or another tool is appended', () => {
    const first = buildAgentChatBlocks([tool('a')])[0]!;
    const updated = buildAgentChatBlocks([
      { ...tool('a'), statusLabel: 'Changed' },
      tool('b'),
    ])[0]!;
    expect(updated.key).toBe(first.key);
  });

  it('finds current work inside nested child tools without creating a second group', () => {
    const child: AgentChatItemView = {
      kind: 'child',
      key: 'child',
      label: 'Child',
      status: 'running',
      statusLabel: null,
      done: false,
      childSessionId: 'child',
      frameId: null,
      brief: null,

      items: [tool('nested')],
    };
    const blocks = buildAgentChatBlocks([child]);
    expect(blocks).toHaveLength(1);
    const block = blocks[0]!;
    if (block.kind !== 'activity-group')
      throw new Error('Expected activity block');
    expect(findAgentChatItem(block.items, 'nested')).toMatchObject({
      key: 'nested',
    });
    expect(findAgentChatItem(block.items, 'missing')).toBeUndefined();
  });
});
