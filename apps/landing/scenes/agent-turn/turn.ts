/**
 * Two ways the same page gets built in the editor window, one after the other.
 *
 * In the chat: the request typed into the composer and sent; the agent
 * reading the page, building it (working frame and indicator
 * while the frame grows and its three bands arrive, as the editor shows what
 * the agent inserts), reviewing it (review scan), then
 * its report; a pause, and the design leaves.
 *
 * Over MCP: the chat closes and Claude Code's terminal comes up beside the
 * canvas. The request is typed there, and the terminal lists the Crystal
 * tools it calls (read, edit, look) as the canvas shows each, as the editor
 * does for an MCP connection (mcp-host/mcpCanvasActivity): the working
 * frame while the design arrives, the look scan; then its
 * answer, a pause, and the design and the terminal leave.
 *
 * Each is a segment the landing plays and loops on its own (`chat`, `mcp`),
 * the terminal shown as a window of its own by a second frame of this page
 * (`?view=terminal`). Every state is a function of scene time.
 */
import { AGENT_CANVAS_SCAN_MS } from '@/features/agent/ui/agentCanvasMotion';
import { mountAgentCanvas } from '../kit/chrome/agent-canvas';
import {
  bandKeyframes,
  buildMs,
  frameFraction,
  frameKeyframes,
} from '../kit/chrome/insert-reveal';
import { mountAgentWork } from '../kit/chrome/agent-work';
import type { SceneDefinition } from '../kit/runtime/clock';
import {
  between,
  keyframesAt,
  markStart,
  presence,
  typed,
} from '../kit/runtime/timeline';

/** One character of the prompt every 20 ms: typed briskly, as pasted text
 * would arrive, so the canvas gets to work within a scroll's reach. */
const TYPE_MS = 20;
/** The running turn's "Working for" chip runs its minute in time-lapse. */
const TURN_SECONDS = 72;
const LAPSE_STEPS = 40;
const ARRIVE = 'cubic-bezier(0.2, 0.7, 0.2, 1)';

/** Each band's foot (nav, heading, plans), as a fraction of the design's
 * height (window.css): the agent builds the page in three edits. */
const BAND_FOOT = [0.14, 0.45, 1] as const;
const BUILD_MS = buildMs(BAND_FOOT);

type Stage = 'empty' | 'sent' | 'reading' | 'editing' | 'done';
type Mode = 'chat' | 'mcp';

/** The turn's moments (ms) for a prompt of `promptLength` characters. */
export function agentTurnTimes(promptLength: number) {
  const typing = 250;
  const sent = typing + TYPE_MS * promptLength + 300;
  const reading = sent + 400;
  // The agent reads the page for as long as the editor's read scan runs;
  // the empty canvas shows no scan, which would sweep over nothing.
  const editing = reading + AGENT_CANVAS_SCAN_MS.read + 50;
  const designIn = editing + 150;
  const review = designIn + BUILD_MS + 550;
  const done = review + 1450;
  const leaving = done + 5500;
  return {
    typing,
    sent,
    reading,
    editing,
    designIn,
    review,
    done,
    leaving,
    end: leaving + 700,
  };
}

/**
 * The MCP turn's moments (ms), from `start`, when the chat has closed, for a
 * request of `promptLength` characters: Claude Code's terminal arrives, the
 * request is typed and sent, and each tool call lands in turn.
 */
export function mcpTurnTimes(start: number, promptLength: number) {
  const terminalIn = start + 200;
  const typing = terminalIn + 900;
  const sent = typing + TYPE_MS * promptLength + 450;
  const read = sent + 900;
  const readResult = read + 700;
  const edit = readResult + 600;
  const designIn = edit + 350;
  const editResult = designIn + BUILD_MS + 300;
  const look = editResult + 500;
  const lookResult = look + AGENT_CANVAS_SCAN_MS.look + 100;
  const done = lookResult + 600;
  const leaving = done + 5000;
  return {
    terminalIn,
    typing,
    sent,
    read,
    readResult,
    edit,
    designIn,
    editResult,
    look,
    lookResult,
    done,
    leaving,
    end: leaving + 700,
  };
}

function required<T extends Element>(doc: Document, selector: string): T {
  const element = doc.querySelector<T>(selector);
  if (!element) throw new Error(`The agent turn page has no ${selector}`);
  return element;
}

const formatTurnClock = (seconds: number) =>
  seconds >= 60
    ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    : `${seconds}s`;

export function createAgentTurn(doc: Document): SceneDefinition {
  const root = doc.documentElement;
  const win = required<HTMLElement>(doc, '.window');
  const prompt = win.dataset.prompt ?? '';
  const titles = Array.from(
    doc.querySelectorAll<HTMLElement>('[data-chat-title]'),
  );
  const draft = titles[0]?.textContent ?? '';
  const chatRow = required<HTMLElement>(doc, '[data-chat-row]');
  const fileRow = required<HTMLElement>(doc, '[data-file-row]');
  const agentWork = mountAgentWork(doc);
  const composer = required<HTMLElement>(
    doc,
    '[data-stage="empty"] .ProseMirror p',
  );
  const send = required<HTMLButtonElement>(
    doc,
    '[data-stage="empty"] button[aria-label="Send"]',
  );
  const design = required<HTMLElement>(doc, '.design');
  const stages = new Map(
    Array.from(doc.querySelectorAll<HTMLElement>('.stage'), (el) => [
      el.dataset.stage,
      el,
    ]),
  );
  // The running turn's "Working for" chip, which the editor ticks live.
  const clocks = Array.from(
    doc.querySelectorAll<HTMLElement>('.stage:not([data-stage="done"]) *'),
  ).filter(
    (el) =>
      !el.children.length &&
      /^(\d+m )?\d+s$/.test(el.textContent?.trim() ?? ''),
  );

  const times = agentTurnTimes(prompt.length);
  const terminal = required<HTMLElement>(doc, '.terminal');
  const mcpPrompt = terminal.dataset.prompt ?? '';
  const mcp = mcpTurnTimes(times.end, mcpPrompt.length);
  const duration = mcp.end;
  const mcpInput = required<HTMLElement>(doc, '[data-terminal-input]');
  const mcpLines = Array.from(
    terminal.querySelectorAll<HTMLElement>('[data-at]'),
  );
  const mcpSpinner = required<HTMLElement>(doc, '[data-terminal-spinner]');
  const mcpClock = required<HTMLElement>(doc, '[data-terminal-clock]');

  // The report and the sent message arrive (CSS keyframes) as their stage appears.
  const sentStage = stages.get('sent');
  const doneStage = stages.get('done');
  if (sentStage) markStart(sentStage, times.sent);
  if (doneStage) markStart(doneStage, times.done);

  // The page as the agent builds it, once for each turn, as the editor shows
  // what the agent inserts (kit/chrome/insert-reveal).
  const builds = [
    { designIn: times.designIn, leaving: times.leaving },
    { designIn: mcp.designIn, leaving: mcp.leaving },
  ];
  keyframesAt(
    required(doc, '.design-frame'),
    duration,
    frameKeyframes(builds, BAND_FOOT, duration),
  );
  doc.querySelectorAll<HTMLElement>('.design-part').forEach((part) => {
    const band = Number(part.style.getPropertyValue('--band'));
    // The first band arrives with the frame itself.
    if (band > 0)
      keyframesAt(part, duration, bandKeyframes(builds, band, duration));
  });
  keyframesAt(required(doc, '.design-label'), duration, [
    { at: 0, opacity: 0 },
    ...builds.flatMap(({ designIn, leaving }) => [
      { at: designIn, opacity: 0, easing: 'ease' },
      { at: designIn + 300, opacity: 1 },
      { at: leaving, opacity: 1, easing: 'ease' },
      { at: leaving + 300, opacity: 0 },
    ]),
    { at: duration, opacity: 0 },
  ]);

  // Claude Code's terminal: up over the canvas once the chat has closed,
  // away with the design.
  const away = { opacity: 0, translate: '0 16px', scale: '0.98' };
  const up = { opacity: 1, translate: '0 0', scale: '1' };
  keyframesAt(terminal, duration, [
    { at: 0, ...away },
    { at: mcp.terminalIn, ...away, easing: ARRIVE },
    { at: mcp.terminalIn + 500, ...up },
    { at: mcp.leaving, ...up, easing: ARRIVE },
    { at: mcp.leaving + 450, ...away },
    { at: duration, ...away },
  ]);
  // The veil over the editor behind the terminal (window.css): from the MCP
  // turn's start until the agent reads the canvas, and back as the design
  // leaves, so each loop starts veiled.
  keyframesAt(required(doc, '.window-veil'), duration, [
    { at: 0, opacity: 0 },
    { at: times.end, opacity: 0 },
    { at: times.end + 1, opacity: 1 },
    { at: mcp.read, opacity: 1, easing: 'ease' },
    { at: mcp.read + 400, opacity: 0 },
    { at: mcp.leaving, opacity: 0, easing: 'ease' },
    { at: mcp.leaving + 450, opacity: 1 },
    { at: duration, opacity: 1 },
  ]);
  const lineAt = (key: string): number => {
    const at = (mcp as Record<string, number>)[key];
    if (at === undefined) throw new Error(`No MCP moment named ${key}`);
    return at;
  };

  // The agent's presence on the canvas, over the frame it works on, as tall
  // as the frame has grown. Before the frame exists, the agent reads the
  // page where it will stand.
  // Measured, not read from offsets: the MCP turn moves the design by a
  // translate, which offsets do not include.
  let frameHeight = 1;
  const canvasHost = required<HTMLElement>(doc, '.canvas');
  const agent = mountAgentCanvas(canvasHost, () => {
    const host = canvasHost.getBoundingClientRect();
    const box = design.getBoundingClientRect();
    return {
      x: box.left - host.left,
      y: box.top - host.top,
      width: box.width,
      height: box.height * frameHeight,
    };
  });
  const canvas = presence([
    agent.working(times.designIn, times.review),
    agent.scan('review', times.review),
    agent.working(mcp.designIn, mcp.editResult),
    agent.scan('look', mcp.look),
  ]);

  const stageAt = (t: number): Stage =>
    t < times.sent
      ? 'empty'
      : t < times.reading
        ? 'sent'
        : t < times.editing
          ? 'reading'
          : t < times.done
            ? 'editing'
            : 'done';

  let shown: Stage | undefined;
  const show = (stage: Stage) => {
    if (stage === shown) return;
    shown = stage;
    root.dataset.stage = stage;
    const title = stage === 'empty' ? draft : (win.dataset.title ?? '');
    titles.forEach((el) => {
      el.textContent = title;
    });
    // As the editor's timeline does, keep the newest message in view.
    const scroller = stages
      .get(stage)
      ?.querySelector<HTMLElement>('.overflow-y-auto');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  };

  const modeAt = (t: number): Mode => (t < times.end ? 'chat' : 'mcp');

  return {
    id: 'agent-turn',
    duration,
    still: times.done + 2000,
    loop: true,
    segments: {
      chat: [0, times.end],
      mcp: [times.end, mcp.end],
    },
    labels: {
      start: 0,
      typing: times.typing,
      sent: times.sent,
      reading: times.reading,
      editing: times.editing,
      'design-in': times.designIn,
      review: times.review,
      done: times.done,
      leaving: times.leaving,
      'mcp-terminal': mcp.terminalIn,
      'mcp-typing': mcp.typing,
      'mcp-sent': mcp.sent,
      'mcp-read': mcp.read,
      'mcp-edit': mcp.edit,
      'mcp-design-in': mcp.designIn,
      'mcp-look': mcp.look,
      'mcp-done': mcp.done,
      'mcp-leaving': mcp.leaving,
    },
    render(t) {
      const mode = modeAt(t);
      if (root.dataset.mode !== mode) root.dataset.mode = mode;
      // The chat waits, empty, behind the closed panel for the next loop.
      show(mode === 'chat' ? stageAt(t) : 'empty');
      // The sidebar marks what is open: the chat or, with it closed, the file.
      chatRow.hidden = mode === 'mcp';
      if (mode === 'mcp') fileRow.setAttribute('aria-current', 'page');
      else fileRow.removeAttribute('aria-current');
      agentWork(
        between(t, times.sent, times.done) || between(t, mcp.read, mcp.done),
      );

      // The first character lands at `typing`, one more every TYPE_MS after.
      const text =
        mode === 'chat'
          ? typed(prompt, times.typing - TYPE_MS, TYPE_MS, t)
          : '';
      if (composer.textContent !== text || !composer.firstChild) {
        composer.textContent = text;
        if (!text) composer.append(doc.createElement('br'));
      }
      // As in the editor: Send is enabled once there is something to send.
      send.disabled = !text;

      const span = times.done - times.sent;
      const tick = Math.min(
        LAPSE_STEPS,
        Math.max(0, Math.floor(((t - times.sent) / span) * LAPSE_STEPS)),
      );
      const clock = formatTurnClock(
        Math.round((TURN_SECONDS * tick) / LAPSE_STEPS),
      );
      clocks.forEach((el) => {
        if (el.textContent !== clock) el.textContent = clock;
      });

      if (
        between(t, times.editing, times.review) ||
        between(t, mcp.edit, mcp.editResult)
      )
        win.dataset.working = '';
      else delete win.dataset.working;

      // The terminal: the request typed into Claude Code's prompt until it
      // is sent, then each line from its moment, the spinner while it works.
      const request =
        t < mcp.sent ? typed(mcpPrompt, mcp.typing - TYPE_MS, TYPE_MS, t) : '';
      if (mcpInput.textContent !== request) mcpInput.textContent = request;
      mcpLines.forEach((line) => {
        const shown = t >= lineAt(line.dataset.at ?? '');
        if (line.hidden === shown) line.hidden = !shown;
      });
      const working = between(t, mcp.sent, mcp.done);
      if (mcpSpinner.hidden === working) mcpSpinner.hidden = !working;
      const elapsed = `${Math.max(0, Math.floor((t - mcp.sent) / 1000))}s`;
      if (mcpClock.textContent !== elapsed) mcpClock.textContent = elapsed;

      const build = t < times.end ? times.designIn : mcp.designIn;
      frameHeight = t < build ? 1 : frameFraction(t, build, BAND_FOOT);
      canvas.sync(t);
    },
  };
}
