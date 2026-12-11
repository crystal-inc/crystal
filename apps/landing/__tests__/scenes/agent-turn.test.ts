import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agentTurnTimes,
  createAgentTurn,
  mcpTurnTimes,
} from '../../scenes/agent-turn/turn';

/** The built page's markup, without its script (the scene is created here). */
const PAGE = readFileSync(
  join(__dirname, '../../public/scenes/agent-turn.html'),
  'utf8',
);
const BODY = PAGE.slice(
  PAGE.indexOf('<body>') + 6,
  PAGE.lastIndexOf('<script>'),
);
const PROMPT =
  'Design a pricing page for Lumen with three plans and a yearly toggle.';
const MCP_PROMPT =
  'Design a pricing page for Lumen in Crystal, with three plans and a yearly toggle.';

function load() {
  document.body.innerHTML = BODY;
  delete document.documentElement.dataset.stage;
  return createAgentTurn(document);
}

const moment = () => ({
  stage: document.documentElement.dataset.stage,
  body: document.body.innerHTML,
});

describe('agent turn scene', () => {
  const original = Element.prototype.animate;
  beforeEach(() => {
    Element.prototype.animate = vi.fn(function (this: Element) {
      return {
        effect: { target: this },
        pause: vi.fn(),
      } as unknown as Animation;
    });
  });
  afterEach(() => {
    Element.prototype.animate = original;
    document.body.replaceChildren();
  });

  it('types one more prompt character every 20 ms from 250 ms', () => {
    const scene = load();
    scene.render(249);
    const composer = document.querySelector(
      '[data-stage="empty"] .ProseMirror p',
    )!;
    expect(composer.textContent).toBe('');
    scene.render(250 + 20 * 2);
    expect(composer.textContent).toBe('Des');
    scene.render(250 + 20 * (PROMPT.length - 1));
    expect(composer.textContent).toBe(PROMPT);
  });

  it('shows each stage of the turn at its time', () => {
    const scene = load();
    const times = agentTurnTimes(PROMPT.length);
    const stages = [
      [0, 'empty'],
      [times.sent, 'sent'],
      [times.reading, 'reading'],
      [times.editing, 'editing'],
      [times.done, 'done'],
    ] as const;
    for (const [t, stage] of stages) {
      scene.render(t);
      expect(document.documentElement.dataset.stage).toBe(stage);
    }
  });

  it.each([3000, 4500, 6000, 8000])(
    'render(12000) then render(%i) equals a fresh render at that moment',
    (t) => {
      const seeked = load();
      seeked.render(12000);
      seeked.render(t);
      const afterSeek = moment();
      const fresh = load();
      fresh.render(t);
      expect(afterSeek).toEqual(moment());
    },
  );

  it('then builds the page again from Claude Code over MCP, with the chat closed', () => {
    const scene = load();
    const chat = agentTurnTimes(PROMPT.length);
    const mcp = mcpTurnTimes(chat.end, MCP_PROMPT.length);
    const root = document.documentElement;
    const input = document.querySelector('[data-terminal-input]')!;
    const shown = () =>
      Array.from(document.querySelectorAll<HTMLElement>('.terminal [data-at]'))
        .filter((line) => !line.hidden)
        .map((line) => line.dataset.at);

    scene.render(chat.done);
    expect(root.dataset.mode).toBe('chat');

    scene.render(mcp.typing + 20 * 5);
    expect(root.dataset.mode).toBe('mcp');
    expect(input.textContent).toBe('Design');
    expect(shown()).toEqual([]);

    scene.render(mcp.edit);
    expect(input.textContent).toBe('');
    expect(shown()).toEqual(['sent', 'read', 'readResult', 'edit']);
    expect(
      document.querySelector('.window')!.hasAttribute('data-working'),
    ).toBe(true);

    scene.render(mcp.done);
    expect(shown()).toEqual([
      'sent',
      'read',
      'readResult',
      'edit',
      'editResult',
      'look',
      'lookResult',
      'done',
    ]);
    expect(
      (document.querySelector('[data-terminal-spinner]') as HTMLElement).hidden,
    ).toBe(true);
  });

  it('labels are in story order and the scene ends 700 ms after the MCP turn leaves', () => {
    const scene = load();
    const times = Object.values(scene.labels);
    expect(Object.keys(scene.labels)).toEqual([
      'start',
      'typing',
      'sent',
      'reading',
      'editing',
      'design-in',
      'review',
      'done',
      'leaving',
      'mcp-terminal',
      'mcp-typing',
      'mcp-sent',
      'mcp-read',
      'mcp-edit',
      'mcp-design-in',
      'mcp-look',
      'mcp-done',
      'mcp-leaving',
    ]);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(scene.duration).toBe(scene.labels['mcp-leaving']! + 700);
    expect(scene.labels).toMatchObject({
      sent: 1930,
      done: 7330,
      leaving: 12830,
    });
  });
});
