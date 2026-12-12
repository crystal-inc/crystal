import { describe, expect, it } from 'vitest';
import { orderAgentList } from '@/features/settings/agentListOrder';

type Row = { name: string; own?: boolean; fills?: boolean };

const builtIn = (name: string, own = false): Row => ({
  name,
  own,
  fills: true,
});
const popular = builtIn;
const other = (name: string, own = false): Row => ({ name, own, fills: false });

const order = (rows: readonly Row[]) => {
  const { shown, more } = orderAgentList(rows, {
    isOwn: (row) => !!row.own,
    fillsList: (row) => !!row.fills,
  });
  return { shown: shown.map((r) => r.name), more: more.map((r) => r.name) };
};

const POPULAR = ['Gemini', 'Vibe', 'Muse', 'Grok', 'OpenCode'];

describe('orderAgentList', () => {
  it.each([
    {
      case: 'nothing set up: Claude Code and Codex on top, Popular fill to seven',
      rows: [
        builtIn('Codex'),
        builtIn('Claude'),
        ...POPULAR.map((n) => popular(n)),
        other('Kimi'),
      ],
      shown: ['Codex', 'Claude', ...POPULAR],
      more: ['Kimi'],
    },
    {
      case: 'own agents first, unconnected Claude Code and Codex lead the rest',
      rows: [
        builtIn('Codex'),
        builtIn('Claude'),
        popular('Gemini', true),
        ...POPULAR.slice(1).map((n) => popular(n)),
        other('Qwen', true),
      ],
      shown: ['Gemini', 'Qwen', 'Codex', 'Claude', 'Vibe', 'Muse', 'Grok'],
      more: ['OpenCode'],
    },
    {
      case: 'a connected built-in leads the own group, the other leads the rest',
      rows: [
        builtIn('Codex'),
        builtIn('Claude', true),
        popular('Gemini', true),
        popular('Vibe'),
      ],
      shown: ['Claude', 'Gemini', 'Codex', 'Vibe'],
      more: [],
    },
    {
      case: 'own agents past the limit are all shown; unconnected built-ins go behind Show more',
      rows: [
        builtIn('Codex'),
        builtIn('Claude'),
        ...['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((n) => other(n, true)),
        popular('Gemini'),
      ],
      shown: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      more: ['Codex', 'Claude', 'Gemini'],
    },
    {
      case: 'little room: the built-ins fill before the Popular agents',
      rows: [
        builtIn('Codex'),
        builtIn('Claude'),
        popular('Gemini'),
        ...['A', 'B', 'C', 'D', 'E', 'F'].map((n) => other(n, true)),
      ],
      shown: ['A', 'B', 'C', 'D', 'E', 'F', 'Codex'],
      more: ['Claude', 'Gemini'],
    },
  ])('$case', ({ rows, shown, more }) => {
    expect(order(rows)).toEqual({ shown, more });
  });
});
