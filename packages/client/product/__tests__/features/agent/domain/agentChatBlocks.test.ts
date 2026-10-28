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

  it.each(['look', 'native:codex:view_image'])(
    'keeps %s outside tool groups and starts a new group after it',
    (name) => {
      const preview = { ...tool('preview'), name, label: 'Viewed an image' };
      const secondPreview = { ...preview, key: 'preview-2' };
      const items = [
        tool('read'),
        tool('edit'),
        preview,
        secondPreview,
        tool('guide'),
        text('answer'),
      ];
      const blocks = buildAgentChatBlocks(items);
      expect(blocks.map((block) => block.key)).toEqual([
        'work:read',
        'preview',
        'preview-2',
        'work:guide',
        'answer',
      ]);
      expect(blocks[0]).toMatchObject({ items: [items[0], items[1]] });
      expect(blocks[1]).toBe(preview);
      expect(blocks[2]).toBe(secondPreview);
      expect(blocks[3]).toMatchObject({ items: [items[4]] });
      expect(blocks[4]).toBe(items[5]);
    },
  );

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
