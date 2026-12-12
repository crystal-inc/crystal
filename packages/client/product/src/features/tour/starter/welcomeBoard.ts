import {
  autoLayoutBody,
  componentsBody,
  effectsBody,
  exportBody,
  importBody,
  mcpBody,
  tokensBody,
} from './boardCards';
import {
  cursor,
  miniNote,
  paperCard,
  selection,
  stickyNote,
  type NoteTone,
} from './boardKit';
import { text } from './markup';
import type { WelcomeImageKeys } from './welcomeImages';

/**
 * The board beside the cover: an intro, then six cards on a white sheet. Rows one and two sit in
 * auto layout; the last row's cards, notes and cursors are dropped where they lie.
 */
export const BOARD = { w: 1440, h: 2490, padding: [120, 72, 152, 72] } as const;
const INTRO_W = 760;
const WIDE = 844;
const NARROW = 404;
const CARD_H = 440;
const SLOT_PAD = 6;

interface Note {
  tone: NoteTone;
  number: string;
  title: string;
  body: string;
  /** Unrotated top-left, in the slot (rows one and two) or the last row. */
  x: number;
  y: number;
  rotation: number;
}

/** A card with the space around it that its note overlaps. */
function slot(id: string, card: string, width: number, note: Note) {
  return `<Frame id="${id}" name="Slot" x={0} y={0} w={${width + SLOT_PAD * 2}} h={${CARD_H + SLOT_PAD * 2}} fill={[]} clip={false}>
    ${card}
    ${stickyNote({ id: `${id}-note`, ...note })}
  </Frame>`;
}

const row = (id: string, slots: string) =>
  `<Frame id="${id}" name="Row" x={0} y={0} w={1296} h={${CARD_H + SLOT_PAD * 2}} sizeW="fill" wSizing="fixed" hSizing="fixed" fill={[]} layout="row" gap={24} padding={0} clip={false}>
  ${slots}
  </Frame>`;

function firstRows(images: WelcomeImageKeys) {
  const card = (
    id: string,
    title: string,
    number: string,
    w: number,
    body: string,
  ) =>
    paperCard({
      id,
      title,
      number,
      w,
      h: CARD_H,
      body,
      x: SLOT_PAD,
      y: SLOT_PAD,
    });
  const slotW = (w: number) => w + SLOT_PAD * 2;
  return [
    row(
      'board-row-1',
      [
        slot(
          'slot-components',
          card(
            'card-components',
            'Components',
            '01',
            WIDE,
            componentsBody(images),
          ),
          WIDE,
          {
            tone: 'butter',
            number: '01',
            title: 'Components and variants',
            body: 'Design it once. Change the main component and every instance follows.',
            x: -12,
            y: 356,
            rotation: -2,
          },
        ),
        slot(
          'slot-tokens',
          card('card-tokens', 'Tokens and themes', '02', NARROW, tokensBody()),
          NARROW,
          {
            tone: 'mist',
            number: '02',
            title: 'Tokens and themes',
            body: 'Colours, type and radii are tokens. Light and dark come from one set, and colours stay bound, never copied by hand.',
            x: slotW(NARROW) + 12 - 256,
            y: 336,
            rotation: 1.5,
          },
        ),
      ].join('\n  '),
    ),
    row(
      'board-row-2',
      [
        slot(
          'slot-layout',
          card(
            'card-layout',
            'Auto layout',
            '03',
            NARROW,
            autoLayoutBody(images),
          ),
          NARROW,
          {
            tone: 'peach',
            number: '03',
            title: 'Auto layout',
            body: 'Frames arrange content in rows and columns, with constraints and column grids, and resize the way you expect.',
            x: -12,
            y: 336,
            rotation: -1.5,
          },
        ),
        slot(
          'slot-effects',
          card('card-effects', 'GPU effects', '04', WIDE, effectsBody()),
          WIDE,
          {
            tone: 'paper',
            number: '04',
            title: 'GPU effects',
            body: "Shader fills, motion and interaction no fill panel can make. They run in Crystal's renderer, move in Live mode and answer the pointer. The cover is one.",
            x: slotW(WIDE) + 12 - 256,
            y: 316,
            rotation: 2,
          },
        ),
      ].join('\n  '),
    ),
  ];
}

const MINIS = [
  { tone: 'butter', label: 'PNG', kind: 'Image', x: 700, y: 548, rotation: -2 },
  { tone: 'mist', label: 'JPG', kind: 'Photo', x: 780, y: 544, rotation: 1.5 },
  { tone: 'paper', label: 'SVG', kind: 'Vector', x: 860, y: 550, rotation: -1 },
  {
    tone: 'peach',
    label: 'PDF',
    kind: 'Document',
    x: 700,
    y: 628,
    rotation: 1,
  },
  { tone: 'mist', label: 'MP4', kind: 'Video', x: 780, y: 630, rotation: -2 },
] as const;

/** Import and Export dropped on the board, Export selected over Import; MCP and the formats below. */
function lastRow(images: WelcomeImageKeys) {
  const exportCard = paperCard({
    id: 'card-export',
    title: 'Export',
    number: '06',
    w: 600,
    h: 404,
    body: exportBody(images),
    x: 8,
    y: 8,
  });
  return `<Frame id="board-row-3" name="Dropped" x={0} y={0} w={1296} h={980} sizeW="fill" fill={[]} clip={false}>
    ${paperCard({ id: 'card-import', title: 'Import', number: '05', w: 700, h: 420, body: importBody(images), x: 24, y: 28, rotation: -2 })}
    ${paperCard({ id: 'card-mcp', title: 'MCP', w: 372, h: 288, body: mcpBody(), x: 276, y: 540, rotation: 1.5 })}
    <Frame id="export-selected" name="Export, selected" x={636} y={92} w={616} h={420} rotation={2} fill={[]} clip={false}>
      ${exportCard}
      ${selection('export-selection', 616, 420, 8)}
    </Frame>
    ${stickyNote({ id: 'note-import', tone: 'butter', number: '05', title: 'Import', body: 'Bring in Figma files and live websites as layers you can edit.', x: -4, y: 352, rotation: -3.5 })}
    ${stickyNote({ id: 'note-export', tone: 'peach', number: '06', title: 'Export', body: 'PNG, JPG, SVG, PDF, MP4 video or working HTML, straight from the canvas.', x: 1044, y: 408, rotation: 3 })}
    ${stickyNote({ id: 'note-mcp', tone: 'mist', number: 'Also', title: 'MCP for your own agents', body: 'Free and unlimited. Connect Claude Code, Cursor or your own agent to the same canvas.', x: 56, y: 800, rotation: -2.5 })}
    ${MINIS.map((mini) => miniNote({ id: `mini-${mini.label.toLowerCase()}`, ...mini })).join('\n    ')}
    <Frame id="mini-slot" name="Empty spot" x={860} y={630} w={68} h={64} fill={[]} stroke={[{"referenceId":"slot","paint":{"type":"solid","color":{"r":0,"g":0,"b":0,"a":1}},"weight":{"kind":"uniform","value":1.5},"opacity":1,"position":"inside","visible":true,"dashPattern":[4,3]}]} bind={{"stroke:slot:paint":{"source":"{note.color.slot}"}}} radius="{board.radius.swatch}" clip={false} />
    ${miniNote({ id: 'mini-html', tone: 'butter', label: 'HTML', kind: 'Working page', x: 874, y: 640, rotation: -4, lifted: true })}
    ${cursor('cursor-agent', 'Agent', '{brand.color.cobalt}', 922, 684)}
    ${cursor('cursor-you', 'You', '{board.color.select}', 627, 492)}
  </Frame>`;
}

// No run spacing: a coloured run's fill mark lands after it, out of schema order. Leading binds whole-Text.
const INTRO_TEXT = `<p>Six things worth knowing. <span fill="{board.color.muted}">The tour showed you around. These are the keys to the canvas you will use every day.</span></p>`;

export function welcomeBoard(images: WelcomeImageKeys, x: number): string {
  return `<Frame id="board" name="Board" x={${x}} y={0} w={${BOARD.w}} h={${BOARD.h}} fill="{board.color.paper}" layout="column" gap={56} padding={${JSON.stringify(BOARD.padding)}} wSizing="fixed" hSizing="fixed" clip={true}>
  ${text('board-intro', 'Intro', { size: '{board.size.intro}', weight: '{brand.weight.medium}', fill: '{board.color.ink}', width: INTRO_W }, INTRO_TEXT, ' autoResize="auto-height" lineHeight="{board.leading.intro}"')}
  <Frame id="board-lessons" name="Lessons" x={0} y={0} w={1296} h={2168} sizeW="fill" wSizing="fixed" hSizing="hug" fill={[]} layout="column" gap={104} padding={0} clip={false}>
  ${firstRows(images).join('\n  ')}
  ${lastRow(images)}
  </Frame>
</Frame>`;
}
