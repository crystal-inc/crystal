import {
  agentBody,
  autoLayoutBody,
  componentsBody,
  effectsBody,
  mcpBody,
  tokensBody,
  transferBody,
} from './boardCards';
import { keyPaperFill } from './keyTexture';
import { run, text } from './markup';
import type { WelcomeImageKeys } from './welcomeImages';

/**
 * The two step frames beside the cover, named 1 and 2: white sheets with the key texture. Each
 * opens with its title and a line on what follows; then each item in turn, marked with its place
 * in the step, its illustration straight on the sheet and a short caption under it.
 */
export const SHEET_W = 1100;
const PAD = { top: 104, side: 72, bottom: 128 } as const;
const COLUMN = SHEET_W - PAD.side * 2;
/** What an illustration may span. */
const INNER = COLUMN;
const BADGE = 24;

/** A step's place marker, in the left margin beside the top of its item. */
function badge(id: string, n: number) {
  return `<Frame id="${id}" name="${n}" absolute={true} x={${-BADGE - 20}} y={2} w={${BADGE}} h={${BADGE}} fill="{board.color.badge}" radius="{board.radius.swatch}" layout="row" justify="center" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed">
      ${text(`${id}-n`, 'Number', { size: '{board.size.ui}', weight: '{brand.weight.semibold}', fill: '{brand.color.white}', width: 8 }, String(n), ' autoResize="auto-width"')}
    </Frame>`;
}

interface Item {
  id: string;
  title: string;
  caption: string;
  /** The caption beside the illustration instead of under it. */
  aside?: boolean;
  /** The illustration, on the sheet itself. */
  body: string;
}

/** One item: the badge, the illustration, and the caption under it. */
function item({ id, title, caption, body, aside = false }: Item, n: number) {
  const flow = aside
    ? 'layout="row" align="start" gap={48}'
    : 'layout="column" gap={18}';
  const stage = aside
    ? `w={${COLUMN / 2}} wSizing="hug"`
    : `w={${COLUMN}} wSizing="fixed"`;
  const captionSize = aside ? 'sizeW="fill" wSizing="fixed"' : 'wSizing="fixed"';
  return `<Frame id="item-${id}" name="${title}" x={0} y={0} w={${COLUMN}} h={400} fill={[]} ${flow} padding={0} wSizing="fixed" hSizing="hug" clip={false}>
    ${badge(`item-${id}-badge`, n)}
    <Frame id="item-${id}-stage" name="Illustration" x={0} y={0} ${stage} h={320} fill={[]} layout="column" align="start" gap={0} padding={0} hSizing="hug" clip={false}>
      ${body}
    </Frame>
    <Frame id="item-${id}-caption" name="Caption" x={0} y={0} w={560} h={60} fill={[]} layout="column" gap={6} padding={${aside ? '[18, 0, 0, 0]' : 0}} ${captionSize} hSizing="hug" clip={false}>
      ${text(`item-${id}-title`, 'Title', { size: '{board.size.noteTitle}', weight: '{brand.weight.semibold}', fill: '{board.color.ink}', width: 560 }, run(title, -1.5), ' sizeW="fill" autoResize="auto-height"')}
      ${text(`item-${id}-text`, 'Text', { size: '{board.size.caption}', weight: '{brand.weight.regular}', fill: '{board.color.muted}', width: 560 }, run(caption, -0.5, 150), ' sizeW="fill" autoResize="auto-height"')}
    </Frame>
  </Frame>`;
}

/** Each step's title, a line per entry, and the line under it on what the step holds. */
const HEADERS = [
  {
    title: ['Everything a design', 'tool should do.'],
    lead: 'Components, tokens and auto layout keep a design consistent as it grows. Import and export take it anywhere.',
  },
  {
    title: ['Paint with the GPU.', 'Design with agents.'],
    lead: 'Shaders that run live, an agent in the app, and your own agents over MCP.',
  },
] as const;
const TITLE_LEADING = 104;

function header(id: string, n: number) {
  const { title, lead } = HEADERS[n - 1]!;
  return `<Frame id="${id}-header" name="Header" x={0} y={0} w={${COLUMN}} h={160} fill={[]} layout="column" gap={16} padding={0} wSizing="fixed" hSizing="hug">
    ${text(`${id}-title`, 'Title', { size: '{brand.size.step}', weight: '{brand.weight.semibold}', fill: '{brand.color.ink}', width: COLUMN }, title.map((line) => `<p>${run(line, -3, TITLE_LEADING)}</p>`).join(''), ' sizeW="fill" autoResize="auto-height"')}
    ${text(`${id}-lead`, 'Lead', { size: '{brand.size.lead}', weight: '{brand.weight.regular}', fill: '{brand.color.muted}', width: COLUMN }, run(lead, -1), ' sizeW="fill" autoResize="auto-height"')}
  </Frame>`;
}

/** One step: its frame's width, and its markup placed at a page `x`. */
export interface Step {
  id: string;
  w: number;
  frame: (x: number) => string;
}

function sheet(n: number, items: readonly Item[]): Step {
  const id = `step-${n}`;
  const frame = (x: number) =>
    `<Frame id="${id}" name="${n}" x={${x}} y={0} w={${SHEET_W}} h={2000} ${keyPaperFill('{board.color.paper}')} layout="column" gap={88} padding={[${PAD.top}, ${PAD.side}, ${PAD.bottom}, ${PAD.side}]} wSizing="fixed" hSizing="hug" clip={true}>
  ${header(id, n)}
  ${items.map((entry, i) => item(entry, i + 1)).join('\n  ')}
</Frame>`;
  return { id, w: SHEET_W, frame };
}

/** The two steps, left to right. */
export function welcomeSteps(images: WelcomeImageKeys): Step[] {
  return [
    sheet(1, [
      {
        id: 'components',
        title: 'Components and variants',
        caption:
          'Reuse anything, from a button to a whole card. Edit the main component and every instance follows.',
        body: componentsBody(INNER),
      },
      {
        id: 'tokens',
        title: 'Tokens and themes',
        caption:
          'Store colours, sizes and type as tokens. Switch from light to dark and every bound layer follows.',
        body: tokensBody(INNER, images),
      },
      {
        id: 'layout',
        title: 'Auto layout',
        caption:
          'Stack content in rows and columns. Everything resizes the way you’d expect it to.',
        body: autoLayoutBody(images, INNER),
      },
      {
        id: 'transfer',
        title: 'Import and export',
        caption:
          'Start from a Figma file or any website, as layers you can edit. Send it out as PNG, JPG, SVG, PDF or MP4 video.',
        body: transferBody(images),
      },
    ]),
    sheet(2, [
      {
        id: 'effects',
        title: 'More than shaders',
        caption:
          'All of it is real layers, running on the GPU.',
        body: effectsBody(INNER),
      },
      {
        id: 'agent',
        title: 'Agent',
        caption:
          'Describe a screen and the agent builds it in real layers, from your own tokens and components.',
        body: agentBody(),
      },
      {
        id: 'mcp',
        title: 'MCP',
        aside: true,
        caption:
          'Claude Code, Codex and your other agents read and edit the canvas over MCP. Free and unlimited.',
        body: mcpBody(),
      },
    ]),
  ];
}
