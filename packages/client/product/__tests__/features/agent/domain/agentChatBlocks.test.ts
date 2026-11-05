import { describe, expect, it } from 'vitest';
import {
  buildAgentChatBlocks,
  findAgentChatItem,
  groupConsecutiveAgentTools,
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

describe('consecutive tool groups', () => {
  it.each([
    'guide',
    'search_images',
    'look',
    'edit',
    'read',
    'native:codex:exec_command',
    'custom_tool',
  ])(
    'groups exact consecutive %s calls, retaining every call and a stable first-call key',
    (name) => {
      const first = {
        ...tool('first'),
        name,
        label: 'First subject',
        status: 'running' as const,
      };
      const second = { ...tool('second'), name, label: 'Second subject' };
      const grouped = groupConsecutiveAgentTools([first, second]);
      expect(grouped).toEqual([
        { kind: 'tool-group', key: 'tools:first', items: [first, second] },
      ]);
      const updated = groupConsecutiveAgentTools([
        { ...first, status: 'completed' as const },
        second,
        { ...second, key: 'third' },
      ]);
      expect(updated[0]!.key).toBe(grouped[0]!.key);
      expect(grouped[0]).toMatchObject({ items: [first, second] });
      if (grouped[0]!.kind !== 'tool-group')
        throw new Error('Expected tool group');
      expect(grouped[0]!.items[0]).toBe(first);
    },
  );

  it('seals runs at every message, notice, activity, child scope and different exact tool name', () => {
    const first = tool('first');
    const boundaries: AgentChatItemView[] = [
      text('assistant'),
      {
        kind: 'user-message',
        key: 'user',
        text: 'Continue',
        attachmentCount: 0,
      },
      {
        kind: 'notice',
        key: 'notice',
        notice: { id: 'notice', severity: 'error', message: 'Problem' },
      },
      {
        kind: 'activity',
        name: 'compaction',
        key: 'activity',
        label: 'Compacting',
        status: 'running',
      },
      { ...tool('native'), name: 'native:claude:Read' },
      {
        kind: 'child',
        key: 'child',
        label: 'Child',
        status: 'completed',
        statusLabel: null,
        done: true,
        childSessionId: 'child',
        frameId: null,
        brief: null,
        items: [tool('inside')],
      },
    ];
    for (const boundary of boundaries) {
      const last = tool('last');
      expect(groupConsecutiveAgentTools([first, boundary, last])).toEqual([
        first,
        boundary,
        last,
      ]);
    }
    expect(groupConsecutiveAgentTools([first])).toEqual([first]);
    expect(groupConsecutiveAgentTools([tool('other-turn')])).toEqual([
      tool('other-turn'),
    ]);
  });

  it('retains errors before successful calls in order without mutating the scope', () => {
    const items = [
      { ...tool('failed'), status: 'failed' as const, detail: 'Unavailable' },
      tool('success'),
    ];
    const snapshot = structuredClone(items);
    expect(groupConsecutiveAgentTools(items)).toMatchObject([
      { items: snapshot },
    ]);
    expect(items).toEqual(snapshot);
  });
});
