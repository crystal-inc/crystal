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

  it('keeps both image inspection tools outside work groups', () => {
    const read = tool('read');
    const edit = tool('edit');
    const look = { ...tool('look'), name: 'look', label: 'Viewed an image' };
    const secondLook = { ...look, key: 'look-2' };
    const middle = { ...tool('middle'), name: 'measure' };
    const native = { ...look, key: 'native', name: 'native:codex:view_image' };
    const secondNative = { ...native, key: 'native-2' };
    const guide = tool('guide');
    const answer = text('answer');
    const blocks = buildAgentChatBlocks([
      read,
      edit,
      look,
      secondLook,
      middle,
      native,
      secondNative,
      guide,
      answer,
    ]);
    expect(blocks.map(({ key }) => key)).toEqual([
      'work:read',
      'look',
      'look-2',
      'work:middle',
      'native',
      'native-2',
      'work:guide',
      'answer',
    ]);
    expect(blocks[0]).toMatchObject({ items: [read, edit] });
    expect(blocks[1]).toBe(look);
    expect(blocks[2]).toBe(secondLook);
    expect(blocks[3]).toMatchObject({ items: [middle] });
    expect(blocks[4]).toBe(native);
    expect(blocks[5]).toBe(secondNative);
    expect(blocks[6]).toMatchObject({ items: [guide] });
    expect(blocks[7]).toBe(answer);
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

describe('consecutive tool groups', () => {
  it('groups exact repeated tool names and keeps first-call identity through completion', () => {
    const names = [
      'guide',
      'search_images',
      'look',
      'edit',
      'read',
      'native:codex:exec_command',
      'custom_tool',
    ];
    const calls = names.map(
      (name) =>
        [
          {
            ...tool(`${name}:first`),
            name,
            label: 'First subject',
            status: 'running' as const,
          },
          { ...tool(`${name}:second`), name, label: 'Second subject' },
        ] as const,
    );
    const grouped = groupConsecutiveAgentTools(calls.flat());
    expect(grouped).toEqual(
      calls.map(([first, second]) => ({
        kind: 'tool-group',
        key: `tools:${first.key}`,
        items: [first, second],
      })),
    );
    for (const [index, [first]] of calls.entries()) {
      const group = grouped[index];
      if (group?.kind !== 'tool-group') throw new Error('Expected tool group');
      expect(group.items[0]).toBe(first);
    }

    const updated = groupConsecutiveAgentTools(
      calls.flatMap(([first, second]) => [
        { ...first, status: 'completed' as const },
        second,
        { ...second, key: `${second.name}:third` },
      ]),
    );
    expect(updated.map(({ key }) => key)).toEqual(
      grouped.map(({ key }) => key),
    );
  });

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
