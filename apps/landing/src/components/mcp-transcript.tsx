import type { CSSProperties, JSX } from 'react';

/**
 * The MCP turn as Claude Code prints it (scenes/agent-turn/build.mjs): the
 * request, each Crystal tool call with its real arguments and its result
 * under ⎿, then the answer. Product output, so the same in every language.
 */
const PROMPT =
  'Design a pricing page for Lumen in Crystal, with three plans and a yearly toggle.';

type Line =
  | { kind: 'prompt'; text: string }
  | { kind: 'call'; tool: string; args: string }
  | { kind: 'result'; text: string }
  | { kind: 'reply'; text: string };

const LINES: readonly Line[] = [
  { kind: 'prompt', text: PROMPT },
  { kind: 'call', tool: 'read', args: 'scope: "page"' },
  {
    kind: 'result',
    text: '{"pages":[{"id":"page-1","name":"Page 1"}],"revision":1}',
  },
  {
    kind: 'call',
    tool: 'edit',
    args: 'ops: [{"op":"insert","pageId":"page-1","text":"<Frame id=\\"pricing\\" …"}]',
  },
  { kind: 'result', text: '{"revision":2,"overriddenByUser":[]}' },
  { kind: 'call', tool: 'look', args: 'ids: ["pricing"]' },
  { kind: 'result', text: '[Image]' },
  {
    kind: 'reply',
    text: 'Added Pricing to Page 1: three plans, Pro highlighted, with a yearly toggle.',
  },
];

/** The lines it stands at, still: the request sent, the first call back. */
const STILL = 3;

/**
 * Claude Code's side of the MCP turn, in a terminal window drawn as the
 * editor's own: its grey shell, the turn written straight on it, not on a
 * terminal's black. It
 * stands still where the turn has begun; pointed at, the turn goes on from
 * there, each next line written in at the foot as the last pushes up
 * (toolkit.css), and it stops where it has got to when the pointer leaves.
 */
export function McpTranscript(): JSX.Element {
  return (
    <div aria-hidden='true' className='mcp-window'>
      <div className='mcp-bar'>
        <span className='mcp-lights'>
          <i />
          <i />
          <i />
        </span>
        <span>claude · ~/lumen</span>
      </div>
      <div className='mcp-transcript'>
        {LINES.map((line, index) => (
          <p
            className='mcp-line'
            data-kind={line.kind}
            data-later={index >= STILL ? '' : undefined}
            key={index}
            style={{ '--line': index - STILL } as CSSProperties}
          >
            <LineText line={line} />
          </p>
        ))}
        <p className='mcp-line mcp-input'>
          <span className='mcp-mark'>❯</span>
          <span className='mcp-caret' />
        </p>
      </div>
    </div>
  );
}

function LineText({ line }: { line: Line }): JSX.Element {
  switch (line.kind) {
    case 'prompt':
      return (
        <>
          <span className='mcp-mark'>❯</span>
          <span className='mcp-text'>{line.text}</span>
        </>
      );
    case 'call':
      return (
        <>
          <span className='mcp-mark'>⏺</span>
          <span className='mcp-text'>
            <b>crystal - {line.tool} (MCP)</b>({line.args})
          </span>
        </>
      );
    case 'result':
      return (
        <>
          <span className='mcp-mark'>⎿</span>
          <span className='mcp-text'>{line.text}</span>
        </>
      );
    case 'reply':
      return (
        <>
          <span className='mcp-mark'>⏺</span>
          <span className='mcp-text'>{line.text}</span>
        </>
      );
  }
}
