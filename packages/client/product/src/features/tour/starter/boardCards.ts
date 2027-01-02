import {
  HALFTONE_FLOW_ID,
  LIGHT_FIELD_ID,
  POINTER_LENS_ID,
} from './landingPrograms';
import { run, text } from './markup';
import { cobaltFieldFill } from './cobaltField';
import { LAUNCH_FILM_ID } from './launchFilm';
import { knobColor, programFill } from './programKit';
import {
  ICON,
  MEDIUM,
  RAISED,
  REGULAR,
  badge,
  dashedStroke,
  frameName,
  icon,
  imageFill,
  selection,
} from './boardKit';
import type { WelcomeImageKeys } from './welcomeImages';

/** What each learning card shows: one focus per card, as real layers. */

const label = (
  id: string,
  body: string,
  size: string,
  fill: string,
  weight = MEDIUM,
) => text(id, 'Label', { size, weight, fill }, body);

// ---- 01 Components: the landing's button-style keys as one component's variants ----

interface ButtonStyle {
  key: string;
  name: string;
  look: string;
  ink: string;
  arrow?: boolean;
}

const BUTTON_STYLES: readonly ButtonStyle[] = [
  {
    key: 'pill',
    name: 'Pill',
    look: 'fill="{board.color.ink}"',
    ink: '{board.color.card}',
  },
  {
    key: 'ghost',
    name: 'Ghost',
    look: 'fill="{board.color.card}" stroke="{board.color.edge}" strokeWidth={1} strokeAlign="inside"',
    ink: '{board.color.ink}',
  },
  {
    key: 'cobalt',
    name: 'Cobalt',
    look: `fill={${cobaltFieldFill({ scale: 160 })}}`,
    ink: '{board.color.card}',
  },
  {
    key: 'halftone',
    name: 'Halftone',
    look: `fill={${programFill(HALFTONE_FLOW_ID, { paper: knobColor('#0A0A0D'), ink: knobColor('#3550E0'), cell: 6, driftSize: 90 })}}`,
    ink: '{board.color.card}',
  },
  {
    key: 'mist',
    name: 'Mist',
    look: 'fill="{brand.color.mist}"',
    ink: '{brand.color.deep}',
  },
  {
    key: 'arrow',
    name: 'Arrow',
    look: 'fill="{board.color.card}" stroke="{board.color.edge}" strokeWidth={1} strokeAlign="inside"',
    ink: '{board.color.ink}',
    arrow: true,
  },
];

/** The arrow drawn at 14 x 10, the button end's own size. */
const ARROW_GLYPH = [
  [
    [0.5, 5],
    [13, 5],
  ],
  [
    [9, 1],
    [13, 5],
    [9, 9],
  ],
] as const;

/** One variant is the button itself: no card behind it. */
function buttonKey({ key, name, look, ink, arrow }: ButtonStyle) {
  const id = `btn-${key}`;
  const end = arrow
    ? `<Frame id="${id}-end" name="Arrow" x={0} y={0} w={34} h={34} fill="{board.color.ink}" radius="{board.radius.pill}" layout="row" justify="center" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={false}>
          ${icon(`${id}-end-icon`, 'Arrow icon', [14, 10], ARROW_GLYPH, false, { stroke: '{board.color.card}', strokeWidth: 1.4 })}
        </Frame>`
    : '';
  return `<Variant id="${id}" name="${name}" variant={{"style":"${name}"}} x={0} y={0} w={120} h={44} ${look} radius="{board.radius.pill}" layout="row" justify="center" align="center" gap={10} padding={[0, ${arrow ? 5 : 22}, 0, 22]} wSizing="hug" hSizing="fixed" clip={true}>
        ${label(`${id}-label`, run('Start free', -1.5), '{board.size.button}', ink)}
        ${end}
      </Variant>`;
}

/** The button set across a body `w` wide; two of its variants paint with the landing's programs. */
export function componentsBody(w: number) {
  const styles = BUTTON_STYLES;
  const setW = w - 8;
  return `<Frame id="cmp-body" name="Body" x={0} y={0} w={${w}} h={118} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={6} padding={[0, 0, 0, 4]} clip={false}>
      ${frameName('cmp-name', 'Button', icon('cmp-name-icon', 'Component', [10, 10], ICON.component, true, { fill: '{board.color.component}' }), '{board.color.component}')}
      <ComponentSet id="btn-set" name="Button" x={0} y={0} w={${setW}} h={100} axes={[{"id":"style","name":"Style","values":${JSON.stringify(styles.map((s) => s.name))},"defaultValue":"Pill"}]} defaultVariant="btn-pill" fill={[]} ${dashedStroke('set', '{board.color.component}', 1, [4, 3])} radius="{board.radius.chip}" layout="row" align="center" distribute="between" gap={12} padding={[28, 24, 28, 24]} wSizing="fixed" hSizing="hug" clip={true}>
      ${styles.map((style) => buttonKey(style)).join('\n      ')}
      </ComponentSet>
    </Frame>`;
}

// ---- Lumen's plan card, the real one from the pricing page ----

/** The Auto layout row's smoke, as Pro wears it; Light is its negative, grey smoke on white. */
function planLook(theme: 'light' | 'dark', images: WelcomeImageKeys) {
  const [smoke] = JSON.parse(imageFill(images.artSmoke)) as Record<
    string,
    unknown
  >[];
  const white = {
    paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
    opacity: 1,
    visible: true,
  };
  const negative = { ...smoke, opacity: 0.4, blendMode: 'difference' };
  return theme === 'light'
    ? {
        fill: JSON.stringify([white, negative]),
        stroke:
          ' stroke="{board.color.line}" strokeWidth={1} strokeAlign="inside"',
        text: '{board.color.ink}',
        muted: '{board.color.muted}',
      }
    : {
        fill: JSON.stringify([smoke]),
        stroke: '',
        text: '{board.color.card}',
        muted: '{board.color.onDark}',
      };
}

/** The Starter plan: its backdrop per theme, its accent from `color.accent`. */
function themedPlan(
  id: string,
  theme: 'light' | 'dark',
  images: WelcomeImageKeys,
) {
  const look = planLook(theme, images);
  const themes = theme === 'dark' ? ' themes={{"mode":"dark"}}' : '';
  return `<Frame id="${id}" name="Starter"${themes} x={0} y={0} w={174} h={204} sizeW="fill" fill={${look.fill}}${look.stroke} radius="{board.radius.plan}" layout="column" gap={20} padding={16} wSizing="fixed" clip={true}>
          <Frame id="${id}-head" name="Heading" x={0} y={0} w={142} h={52} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={6} padding={0} clip={false}>
            ${label(`${id}-title`, run('Starter', -2), '{board.size.plan}', look.text)}
            ${text(`${id}-desc`, 'Description', { size: '{board.size.layer}', weight: REGULAR, fill: look.muted, width: 142 }, `<p>${run('For side projects and first experiments.', -0.5, 140)}</p>`, ' autoResize="auto-height" sizeW="fill"')}
          </Frame>
          <Frame id="${id}-price" name="Price" x={0} y={0} w={142} h={44} fill={[]} layout="row" align="baseline" gap={4} padding={0} clip={false}>
            ${label(`${id}-amount`, run('$0', -4), '{board.size.price}', look.text)}
            ${label(`${id}-per`, run('/ month'), '{board.size.small}', look.muted, REGULAR)}
          </Frame>
          <Frame id="${id}-cta" name="Button" x={0} y={0} w={142} h={32} sizeW="fill" wSizing="fixed" hSizing="fixed" fill="{color.accent}" radius="{board.radius.pill}" layout="row" justify="center" align="center" gap={0} padding={0} clip={false}>
            ${label(`${id}-cta-label`, run('Start free'), '{board.size.ui}', '{color.onAccent}')}
          </Frame>
        </Frame>`;
}

const swatch = (id: string, theme?: string) =>
  `<Frame id="${id}" name="Swatch"${theme ? ` themes={{"mode":"${theme}"}}` : ''} x={0} y={0} w={16} h={16} fill="{color.accent}" stroke="{board.color.swatch}" strokeWidth={1} strokeAlign="inside" radius="{board.radius.swatch}" clip={false} />`;

const wire = (id: string) =>
  `<Frame id="${id}" name="Binding" x={0} y={0} w={174} h={20} sizeW="fill" wSizing="fixed" fill={[]} layout="row" justify="center" gap={0} padding={0} clip={false}>
          ${icon(
            `${id}-line`,
            'Line',
            [1, 20],
            [
              [
                [0.5, 0],
                [0.5, 20],
              ],
            ],
            false,
            {
              strokeMarkup: dashedStroke(
                `${id}-dash`,
                '{board.color.select}',
                1,
                [3, 3],
              ),
            },
          )}
        </Frame>`;

// ---- 02 Tokens: one card in Light and Dark, its accent from the token they bind ----

/** Light and Dark side by side, each half of a body `w` wide. */
export function tokensBody(w: number, images: WelcomeImageKeys) {
  const side = (id: string, name: string, theme: 'light' | 'dark') =>
    `<Frame id="${id}" name="${name}" x={0} y={0} w={174} h={224} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={6} padding={0} clip={false}>
        ${frameName(`${id}-name`, name)}
        ${themedPlan(`${id}-plan`, theme, images)}
      </Frame>`;
  return `<Frame id="tok-body" name="Body" x={0} y={0} w={${w}} h={280} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={0} padding={0} clip={false}>
      <Frame id="tok-themes" name="Themes" x={0} y={0} w={${w}} h={224} sizeW="fill" wSizing="fixed" fill={[]} layout="row" gap={16} padding={0} clip={false}>
        ${side('tok-light', 'Light', 'light')}
        ${side('tok-dark', 'Dark', 'dark')}
      </Frame>
      <Frame id="tok-wires" name="Bindings" x={0} y={0} w={${w}} h={20} sizeW="fill" wSizing="fixed" fill={[]} layout="row" gap={16} padding={0} clip={false}>
        ${wire('tok-wire-light')}
        ${wire('tok-wire-dark')}
      </Frame>
      <Frame id="tok-row" name="color.accent" x={0} y={0} w={${w}} h={36} sizeW="fill" wSizing="fixed" hSizing="fixed" ${RAISED} radius="{board.radius.panel}" layout="row" align="center" gap={8} padding={[0, 12, 0, 12]} clip={false}>
        ${label('tok-row-name', run('color.accent'), '{board.size.ui}', '{board.color.ink}')}
        <Frame id="tok-row-space" name="Space" x={0} y={0} w={10} h={1} sizeW="fill" fill={[]} clip={false} />
        ${swatch('tok-row-light')}
        ${label('tok-row-light-name', run('Light'), '{board.size.small}', '{board.color.muted}', REGULAR)}
        ${swatch('tok-row-dark', 'dark')}
        ${label('tok-row-dark-name', run('Dark'), '{board.size.small}', '{board.color.muted}', REGULAR)}
      </Frame>
    </Frame>`;
}

// ---- 03 Auto layout: the selected Plans row ----

interface CompactPlan {
  key: string;
  name: string;
  price: string;
  per: string;
  cta: string;
}

const PLANS: readonly CompactPlan[] = [
  {
    key: 'starter',
    name: 'Starter',
    price: '$0',
    per: '/ month',
    cta: 'Start free',
  },
  {
    key: 'pro',
    name: 'Pro',
    price: '$24',
    per: '/ editor / month',
    cta: 'Start 14-day trial',
  },
  {
    key: 'team',
    name: 'Team',
    price: '$48',
    per: '/ editor / month',
    cta: 'Talk to us',
  },
];

function compactPlan(
  { key, name, price, per, cta }: CompactPlan,
  images: WelcomeImageKeys,
) {
  const id = `al-${key}`;
  const pro = key === 'pro';
  const look = pro
    ? `fill={${imageFill(images.artSmoke)}}`
    : 'fill="{board.color.card}" stroke="{board.color.line}" strokeWidth={1} strokeAlign="inside"';
  const ink = pro ? '{board.color.card}' : '{board.color.ink}';
  const muted = pro ? '{board.color.onDark}' : '{board.color.muted}';
  const button =
    key === 'starter'
      ? 'fill={[]} stroke="{board.color.edge}" strokeWidth={1} strokeAlign="inside"'
      : pro
        ? 'fill="{board.color.card}"'
        : 'fill="{board.color.ink}"';
  const buttonInk = key === 'team' ? '{board.color.card}' : '{board.color.ink}';
  return `<Frame id="${id}" name="${name}" x={0} y={0} w={104} h={208} sizeW="fill" sizeH="fill" wSizing="fixed" hSizing="fixed" ${look} radius="{board.radius.plan}" layout="column" distribute="between" gap={0} padding={[14, 10, 10, 10]} clip={true}>
          <Frame id="${id}-top" name="Heading" x={0} y={0} w={84} h={80} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={10} padding={0} clip={false}>
            ${label(`${id}-title`, run(name, -2), '{board.size.planSmall}', ink)}
            <Frame id="${id}-price" name="Price" x={0} y={0} w={84} h={50} fill={[]} layout="column" gap={2} padding={0} clip={false}>
              ${label(`${id}-amount`, run(price, -4), '{board.size.priceSmall}', ink)}
              ${label(`${id}-per`, run(per), '{board.size.tiny}', muted, REGULAR)}
            </Frame>
          </Frame>
          <Frame id="${id}-cta" name="Button" x={0} y={0} w={84} h={26} sizeW="fill" wSizing="fixed" hSizing="fixed" ${button} radius="{board.radius.pill}" layout="row" justify="center" align="center" gap={0} padding={0} clip={false}>
            ${label(`${id}-cta-label`, run(cta), '{board.size.micro}', buttonInk)}
          </Frame>
        </Frame>`;
}

const gapMark = (id: string, x: number) =>
  `<Frame id="${id}" name="Gap" x={${x}} y={14} w={12} h={208} absolute={true} fill="{board.color.selectTint}" stroke={[{"referenceId":"edges","paint":{"type":"solid","color":{"r":0,"g":0,"b":0,"a":1}},"weight":{"kind":"per-side","values":{"top":0,"right":1,"bottom":0,"left":1}},"opacity":1,"position":"inside","visible":true}]} bind={{"stroke:edges:paint":{"source":"{board.color.select}"}}} clip={false} />`;

/** The selected Plans row at width `w`: three Fill plans, padding 14, gaps 12. */
export function autoLayoutBody(images: WelcomeImageKeys, w: number) {
  const plan = (w - 14 * 2 - 12 * 2) / 3;
  const gaps = [14 + plan, 14 + plan * 2 + 12].map(Math.round);
  return `<Frame id="al-body" name="Body" x={0} y={0} w={${w}} h={256} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={6} padding={0} clip={false}>
      ${frameName('al-name', 'Plans', icon('al-name-icon', 'Auto layout', [11, 11], ICON.columns, true, { stroke: '{board.color.label}' }))}
      <Frame id="al-plans" name="Plans" x={0} y={0} w={${w}} h={236} sizeW="fill" wSizing="fixed" hSizing="fixed" fill="{board.color.card}" stroke="{board.color.hairline}" strokeWidth={1} strokeAlign="inside" layout="row" gap={12} padding={14} clip={false}>
        ${PLANS.map((p) => compactPlan(p, images)).join('\n        ')}
        ${gaps.map((x, i) => gapMark(`al-gap-${i + 1}`, x)).join('\n        ')}
        ${gaps.map((x, i) => badge(`al-gap-${i + 1}-size`, '12', x - 3, 132)).join('\n        ')}
        ${selection('al-selection', w, 236)}
        ${badge('al-size', `${w} Fill × Hug`, Math.round(w / 2 - 45), 245)}
      </Frame>
    </Frame>`;
}

// ---- 04 GPU effects: the landing's three programs, live ----

function effectTile(
  id: string,
  name: string,
  w: number,
  fill: string,
  content: string,
  padding = '12',
) {
  return `<Frame id="${id}" name="${name}" x={0} y={0} w={${w}} h={280} fill={${fill}} stroke="{board.color.line}" strokeWidth={1} strokeAlign="inside" effects="{board.effect.raised}" radius="{board.radius.tile}" layout="column" gap={0} padding={${padding}} wSizing="fixed" hSizing="fixed" clip={true}>
        ${content}
      </Frame>`;
}

const TILE_GAP = 18;

/** A tile running a program, named on its layer only. */
function programTile(
  id: string,
  name: string,
  w: number,
  fill: string,
  extra = '',
) {
  return effectTile(id, name, w, fill, extra);
}

/** One row of the effects: a line on what its tiles show, then the tiles, with `overlay` over them. */
function effectRow(
  id: string,
  name: string,
  line: string,
  w: number,
  tiles: string,
  overlay = '',
) {
  return `<Frame id="${id}" name="${name}" x={0} y={0} w={${w}} h={320} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={14} padding={0} clip={false}>
        ${label(`${id}-line`, run(line, -0.5), '{board.size.caption}', '{board.color.subtle}', REGULAR)}
        <Frame id="${id}-tiles" name="Tiles" x={0} y={0} w={${w}} h={280} sizeW="fill" wSizing="fixed" fill={[]} layout="row" gap={${TILE_GAP}} padding={0} clip={false}>
          ${tiles}${overlay}
        </Frame>
      </Frame>`;
}

const VIDEO_PANEL_W = 248;

/** A value box of the video export row. */
const videoField = (id: string, value: string, w: number) =>
  `<Frame id="${id}" name="Field" x={0} y={0} w={${w}} h={28} fill="{board.color.field}" radius="{board.radius.field}" layout="row" align="center" gap={0} padding={[0, 8, 0, 8]} wSizing="fixed" hSizing="fixed" clip={false}>
            ${label(`${id}-value`, run(value), '{board.size.ui}', '{board.color.ink}', REGULAR)}
          </Frame>`;

/** The properties panel's video export: duration, scale, frame rate and the button. */
function videoExportPanel() {
  return `<Frame id="fx-video-panel" name="Export" x={0} y={0} w={${VIDEO_PANEL_W}} h={140} ${RAISED} radius="{board.radius.card}" layout="column" gap={12} padding={16} wSizing="fixed" hSizing="hug" clip={false}>
        ${label('fx-video-title', run('Export'), '{board.size.ui}', '{board.color.ink}')}
        <Frame id="fx-video-fields" name="Settings" x={0} y={0} w={216} h={28} fill={[]} layout="row" gap={6} padding={0} clip={false}>
          ${videoField('fx-video-duration', '5 s', 64)}
          ${videoField('fx-video-scale', '1×', 52)}
          ${videoField('fx-video-fps', '30 fps', 86)}
        </Frame>
        <Frame id="fx-video-button" name="Export video" x={0} y={0} w={216} h={32} sizeW="fill" wSizing="fixed" hSizing="fixed" fill="{board.color.field}" radius="{board.radius.field}" layout="row" justify="center" align="center" gap={8} padding={0} clip={false}>
          ${icon('fx-video-button-icon', 'Download', [10, 12], ICON.download, false, { stroke: '{board.color.ink}', strokeWidth: 1.3 })}
          ${label('fx-video-button-label', run('Export video'), '{board.size.ui}', '{board.color.ink}')}
        </Frame>
      </Frame>`;
}

/** A motion piece: Lumen's launch film, drawn by one program, ready to go out as video. */
function launchFilm(w: number) {
  return effectTile(
    'fx-film',
    'Launch film',
    w,
    programFill(LAUNCH_FILM_ID),
    '',
    '0',
  );
}

/**
 * The programs as three rows across a body `w` wide: fills that move on their own, effects that
 * follow the cursor, then a motion piece beside the video export that sends it out.
 */
export function effectsBody(w: number) {
  const tileW = Math.floor((w - TILE_GAP) / 2);
  const moving = [
    programTile(
      'fx-light',
      'Light field',
      tileW,
      programFill(LIGHT_FIELD_ID, { bandSize: 50 }),
    ),
    programTile(
      'fx-halftone',
      'Halftone flow',
      tileW,
      programFill(HALFTONE_FLOW_ID),
    ),
  ].join('\n          ');
  // One cursor for both tiles, in the gap between them, its tip on the seam.
  const pointer = `
          <Frame id="fx-pointer" name="Pointer" x={${tileW + TILE_GAP / 2 - 1}} y={150} w={18} h={20} absolute={true} fill={[]} clip={false}>
            ${icon('fx-pointer-arrow', 'Arrow', [16, 20], ICON.cursor, true, { fill: '{board.color.ink}', stroke: '{board.color.card}', strokeWidth: 1.4 })}
          </Frame>`;
  const interactive = [
    programTile(
      'fx-lens',
      'Pointer lens',
      tileW,
      programFill(POINTER_LENS_ID, { rest: [0.47, 0.46], reach: 80 }),
    ),
    programTile('fx-cobalt', 'Cobalt field', tileW, cobaltFieldFill()),
  ].join('\n          ');
  const video = [
    launchFilm(w - TILE_GAP - VIDEO_PANEL_W),
    videoExportPanel(),
  ].join('\n          ');
  return `<Frame id="fx-body" name="Body" x={0} y={0} w={${w}} h={1000} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={40} padding={0} clip={false}>
      ${effectRow('fx-moving', 'Moves on its own', 'A fill that moves on its own, live on the canvas.', w, moving)}
      ${effectRow('fx-interactive', 'Follows the cursor', 'Effects that respond to the cursor as you move over them.', w, interactive, pointer)}
      ${effectRow('fx-video', 'Video', 'Motion pieces, product loops, even full videos, straight from the canvas.', w, video)}
    </Frame>`;
}

// ---- 05 Import: Lumen's live page becoming layers ----

interface LayerRow {
  name: string;
  depth: 0 | 1 | 2;
  glyph: 'frame' | 'square' | 'text' | 'columns' | 'diamond';
  on?: boolean;
}

const LAYERS: readonly LayerRow[] = [
  { name: 'Pricing', depth: 0, glyph: 'frame' },
  { name: 'Nav', depth: 1, glyph: 'square' },
  { name: 'Hero', depth: 1, glyph: 'square' },
  { name: 'Headline', depth: 2, glyph: 'text', on: true },
  { name: 'Subhead', depth: 2, glyph: 'text' },
  { name: 'Billing toggle', depth: 1, glyph: 'square' },
  { name: 'Plans', depth: 1, glyph: 'columns' },
  { name: 'Starter', depth: 2, glyph: 'diamond' },
  { name: 'Pro', depth: 2, glyph: 'diamond' },
  { name: 'Team', depth: 2, glyph: 'diamond' },
];

function layerRow(
  prefix: string,
  { name, depth, glyph, on }: LayerRow,
  i: number,
) {
  const id = `${prefix}-${i}`;
  const component = glyph === 'diamond';
  const ink = component ? '{board.color.component}' : '{board.color.ink}';
  const glyphMarkup =
    glyph === 'text'
      ? `<Frame id="${id}-icon" name="Text icon" x={0} y={0} w={12} h={12} fill={[]} layout="row" justify="center" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={false}>
            ${label(`${id}-icon-t`, run('T'), '{board.size.tiny}', '{board.color.subtle}', '{brand.weight.semibold}')}
          </Frame>`
      : icon(
          `${id}-icon`,
          'Icon',
          glyph === 'diamond' ? [12, 12] : [11, 11],
          ICON[glyph],
          glyph !== 'frame',
          {
            stroke: component
              ? '{board.color.component}'
              : glyph === 'frame'
                ? '{board.color.ink}'
                : '{board.color.subtle}',
            strokeWidth: component ? 1.3 : 1.1,
          },
        );
  return `<Frame id="${id}" name="${name}" x={0} y={0} w={150} h={26} sizeW="fill" wSizing="fixed" hSizing="fixed" fill="${on ? '{board.color.selectTint}' : '{board.color.card}'}" layout="row" align="center" gap={7} padding={[0, 12, 0, ${12 + depth * 14}]} clip={false}>
          ${glyphMarkup}
          ${label(`${id}-name`, run(name), '{board.size.ui}', ink, REGULAR)}
        </Frame>`;
}

/** The editor's Layers panel: a header, then one row per layer. */
function layersPanel(
  id: string,
  rows: readonly LayerRow[],
  w: number,
  h: number,
  rowPrefix = `${id}-row`,
) {
  return `<Frame id="${id}" name="Layers" x={0} y={0} w={${w}} h={${h}} ${RAISED} radius="{board.radius.card}" layout="column" gap={0} padding={[6, 0, 6, 0]} wSizing="fixed" clip={true}>
        <Frame id="${id}-head" name="Header" x={0} y={0} w={${w}} h={28} sizeW="fill" wSizing="fixed" fill={[]} layout="row" gap={0} padding={[6, 12, 8, 12]} clip={false}>
          ${label(`${id}-title`, run('Layers'), '{board.size.layer}', '{board.color.ink}')}
        </Frame>
        ${rows.map((row, i) => layerRow(rowPrefix, row, i)).join('\n        ')}
      </Frame>`;
}

export function importBody(images: WelcomeImageKeys) {
  return `<Frame id="imp-body" name="Body" x={0} y={0} w={624} h={320} fill={[]} layout="row" align="start" gap={10} padding={[0, 0, 0, 4]} clip={false}>
      <Frame id="imp-browser" name="Browser" x={0} y={0} w={380} h={265} ${RAISED} radius="{board.radius.panel}" layout="column" gap={0} padding={0} wSizing="fixed" clip={true}>
        <Frame id="imp-bar" name="Address bar" x={0} y={0} w={380} h={34} sizeW="fill" wSizing="fixed" hSizing="fixed" fill={[]} layout="row" align="center" gap={10} padding={[0, 12, 0, 12]} clip={false}>
          <Frame id="imp-lights" name="Window controls" x={0} y={0} w={34} h={8} fill={[]} layout="row" gap={5} padding={0} clip={false}>
            ${[0, 1, 2].map((i) => `<Ellipse id="imp-light-${i}" name="Control" x={0} y={0} w={8} h={8} fill="{board.color.lights}" />`).join('\n            ')}
          </Frame>
          <Frame id="imp-url" name="Address" x={0} y={0} w={300} h={22} sizeW="fill" wSizing="fixed" hSizing="fixed" fill="{board.color.field}" radius="{board.radius.field}" layout="row" align="center" gap={6} padding={[0, 8, 0, 8]} clip={false}>
            <Ellipse id="imp-url-globe" name="Globe" x={0} y={0} w={10} h={10} fill={[]} stroke="{board.color.muted}" strokeWidth={1.1} strokeAlign="inside" />
            ${label('imp-url-text', run('lumen.com/pricing'), '{board.size.small}', '{board.color.subtle}', REGULAR)}
          </Frame>
        </Frame>
        <Frame id="imp-bar-edge" name="Divider" x={0} y={0} w={380} h={1} sizeW="fill" fill="{board.color.hairline}" clip={false} />
        <Frame id="imp-page" name="lumen.com/pricing" x={0} y={0} w={380} h={230} sizeW="fill" fill={${imageFill(images.lumenPricing)}} clip={true} />
      </Frame>
      <Frame id="imp-arrow" name="Becomes" x={0} y={0} w={22} h={132} fill={[]} layout="column" justify="end" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={false}>
        ${icon('imp-arrow-icon', 'Arrow', [22, 14], ICON.arrow, false, { stroke: '{board.color.muted}', strokeWidth: 1.3 })}
      </Frame>
      ${layersPanel('imp-layers', LAYERS, 198, 312, 'imp-layer')}
    </Frame>`;
}

// ---- Export: the formats a design goes out in ----

const FORMATS = ['PNG', 'JPG', 'SVG', 'PDF', 'MP4'] as const;

const formatChip = (format: string, i: number) => {
  const on = i === 0;
  const edge = on
    ? 'stroke="{board.color.ink}" strokeWidth={1.5}'
    : 'stroke="{board.color.edge}" strokeWidth={1}';
  return `<Frame id="exp-format-${i}" name="${format}" x={0} y={0} w={56} h={34} fill="{board.color.card}" ${edge} strokeAlign="inside" radius="{board.radius.chip}" layout="row" justify="center" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={false}>
          ${label(`exp-format-${i}-label`, run(format), '{board.size.ui}', on ? '{board.color.ink}' : '{board.color.subtle}')}
        </Frame>`;
};

/** A live page brought in as layers, then out again in each format. */
export function transferBody(images: WelcomeImageKeys) {
  return `<Frame id="io-body" name="Body" x={0} y={0} w={740} h={320} fill={[]} layout="row" align="center" gap={10} padding={0} wSizing="hug" hSizing="hug" clip={false}>
      ${importBody(images)}
      ${icon('io-arrow', 'Arrow', [22, 14], ICON.arrow, false, { stroke: '{board.color.muted}', strokeWidth: 1.3 })}
      <Frame id="exp-formats" name="Formats" x={0} y={0} w={56} h={194} fill={[]} layout="column" gap={6} padding={0} clip={false}>
        ${FORMATS.map(formatChip).join('\n        ')}
      </Frame>
    </Frame>`;
}

// ---- MCP: Claude Code's turn, as the landing prints it ----

/** The ask the in-app agent and Claude Code both answer, so the two read as one story. */
const LUMEN_PROMPT =
  'Design a pricing page for Lumen, with three plans and a yearly toggle.';

const MONO = '{brand.font.mono}';
const MCP_W = 440;
const MCP_TEXT_W = MCP_W - 32 - 16;

type McpLine =
  | { kind: 'prompt'; text: string }
  | { kind: 'call'; tool: string; args: string }
  | { kind: 'result'; text: string }
  | { kind: 'reply'; text: string };

/** The landing's MCP turn (`apps/landing` mcp-transcript): request, each Crystal call and its result, the answer. */
const MCP_TURN: readonly McpLine[] = [
  {
    kind: 'prompt',
    text: LUMEN_PROMPT.replace('Lumen,', 'Lumen in Crystal,'),
  },
  { kind: 'call', tool: 'read', args: 'scope: "page"' },
  {
    kind: 'result',
    text: '{"pages":[{"id":"page-1","name":"Page 1"}],"revision":1}',
  },
  {
    kind: 'call',
    tool: 'edit',
    args: 'ops: [{"op":"insert","pageId":"page-1","text":"&lt;Frame id=\\"pricing\\" …"}]',
  },
  { kind: 'result', text: '{"revision":2,"overriddenByUser":[]}' },
  { kind: 'call', tool: 'look', args: 'ids: ["pricing"]' },
  { kind: 'result', text: '[Image]' },
  {
    kind: 'reply',
    text: 'Added Pricing to Page 1: three plans, Pro highlighted, with a yearly toggle.',
  },
];

/** The mark column: Claude Code's prompt chevron, step dot and result elbow, drawn as shapes. */
function mcpMark(id: string, kind: McpLine['kind']) {
  const shape =
    kind === 'prompt'
      ? icon(
          `${id}-chevron`,
          'Prompt',
          [5, 8],
          [
            [
              [0.5, 0.5],
              [4.5, 4],
              [0.5, 7.5],
            ],
          ],
          false,
          { stroke: '{board.color.muted}', strokeWidth: 1.3 },
        )
      : kind === 'result'
        ? icon(
            `${id}-elbow`,
            'Result',
            [7, 7],
            [
              [
                [0.5, 0],
                [0.5, 6.5],
                [7, 6.5],
              ],
            ],
            false,
            { stroke: '{board.color.muted}', strokeWidth: 1 },
          )
        : `<Ellipse id="${id}-dot" name="Step" x={0} y={0} w={7} h={7} fill="${kind === 'call' ? '{board.color.call}' : '{board.color.ink}'}" />`;
  return `<Frame id="${id}-mark" name="Mark" x={0} y={0} w={16} h={18} fill={[]} layout="row" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={false}>
            ${shape}
          </Frame>`;
}

const strong = (body: string) => `<span weight={600}>${body}</span>`;

const mcpSpan = (body: string, fill: string, weight?: number) =>
  `<span fill="${fill}"${weight ? ` weight={${weight}}` : ''}>${body}</span>`;

function mcpLine(line: McpLine, i: number) {
  const id = `mcp-line-${i + 1}`;
  const body =
    line.kind === 'call'
      ? `${mcpSpan(`crystal - ${line.tool} (MCP)`, '{board.color.ink}', 600)}${mcpSpan(`(${line.args})`, '{board.color.callArgs}')}`
      : mcpSpan(
          line.text,
          line.kind === 'result' ? '{board.color.muted}' : '{board.color.ink}',
        );
  const wraps = line.kind === 'prompt';
  const fit = wraps ? '' : ' truncate="ending" maxLines={1}';
  const indent = line.kind === 'result' ? 16 : 0;
  const top = line.kind === 'reply' ? 6 : 0;
  return `<Frame id="${id}" name="Line" x={0} y={0} w={${MCP_TEXT_W + 16}} h={18} sizeW="fill" wSizing="fixed" hSizing="hug" fill={[]} layout="row" align="start" gap={0} padding={[${top}, 0, ${wraps ? 6 : 0}, ${indent}]} clip={false}>
          ${mcpMark(id, line.kind)}
          ${text(`${id}-text`, 'Text', { size: '{board.size.layer}', weight: REGULAR, fill: '{board.color.ink}', family: MONO, width: MCP_TEXT_W - indent }, body, ` sizeW="fill" autoResize="auto-height"${fit}`)}
        </Frame>`;
}

export function mcpBody() {
  return `<Frame id="mcp-terminal" name="Claude Code" x={0} y={0} w={${MCP_W}} h={300} fill="{board.color.window}" stroke="{board.color.windowEdge}" strokeWidth={1} strokeAlign="inside" effects="{board.effect.raised}" radius="{board.radius.card}" layout="column" gap={0} padding={0} wSizing="fixed" hSizing="hug" clip={true}>
      <Frame id="mcp-bar" name="Title bar" x={0} y={0} w={${MCP_W}} h={30} sizeW="fill" wSizing="fixed" hSizing="fixed" fill={[]} layout="row" align="center" gap={12} padding={[0, 12, 0, 12]} clip={false}>
        <Frame id="mcp-lights" name="Window controls" x={0} y={0} w={39} h={9} fill={[]} layout="row" gap={6} padding={0} clip={false}>
          ${[0, 1, 2].map((i) => `<Ellipse id="mcp-light-${i}" name="Control" x={0} y={0} w={9} h={9} fill="{board.color.edge}" />`).join('\n          ')}
        </Frame>
        ${label('mcp-title', run('claude · ~/lumen'), '{board.size.small}', '{board.color.muted}', REGULAR)}
      </Frame>
      <Frame id="mcp-turn" name="Turn" x={0} y={0} w={${MCP_W}} h={240} sizeW="fill" wSizing="fixed" hSizing="hug" fill={[]} layout="column" gap={5} padding={[14, 16, 12, 16]} clip={false}>
        ${MCP_TURN.map(mcpLine).join('\n        ')}
        <Frame id="mcp-input" name="Input" x={0} y={0} w={${MCP_TEXT_W + 16}} h={30} sizeW="fill" wSizing="fixed" hSizing="hug" fill={[]} layout="column" gap={10} padding={[7, 0, 0, 0]} clip={false}>
          <Frame id="mcp-input-edge" name="Divider" x={0} y={0} w={${MCP_TEXT_W + 16}} h={1} sizeW="fill" fill="{board.color.hairline}" clip={false} />
          <Frame id="mcp-input-row" name="Prompt" x={0} y={0} w={40} h={18} fill={[]} layout="row" align="center" gap={0} padding={0} clip={false}>
            ${mcpMark('mcp-input', 'prompt')}
            <Frame id="mcp-caret" name="Caret" x={0} y={0} w={7} h={14} fill="{board.color.caret}" clip={false} />
          </Frame>
        </Frame>
      </Frame>
    </Frame>`;
}

// ---- 07 Agent: the editor's chat, one finished turn, and the layers it built ----

const AGENT_LAYERS: readonly LayerRow[] = [
  { name: 'Pricing', depth: 0, glyph: 'frame' },
  { name: 'Nav', depth: 1, glyph: 'square' },
  { name: 'Hero', depth: 1, glyph: 'square' },
  { name: 'Billing toggle', depth: 1, glyph: 'square' },
  { name: 'Plans', depth: 1, glyph: 'columns' },
  { name: 'Plan card', depth: 2, glyph: 'diamond', on: true },
  { name: 'Plan card', depth: 2, glyph: 'diamond' },
  { name: 'Plan card', depth: 2, glyph: 'diamond' },
];

const POINTS = [
  'Monthly and yearly toggle, yearly saves 20%',
  'Plan card is one component, three variants',
  'Checked contrast and spacing',
] as const;

const AGENT_CHAT_W = 540;
const AGENT_LOG_W = AGENT_CHAT_W - 32;
const AGENT_ASK_W = 360;

const chatText = (id: string, body: string, fill: string, width = 120) =>
  text(
    id,
    'Text',
    { size: '{board.size.ui}', weight: REGULAR, fill, width },
    body,
  );

const agentStep = (id: string, name: string) =>
  `<Frame id="${id}" name="${name}" x={0} y={0} w={200} h={18} fill={[]} layout="row" align="center" gap={8} padding={0} clip={false}>
            <Ellipse id="${id}-dot" name="Step" x={0} y={0} w={5} h={5} fill="{board.color.faint}" />
            ${chatText(`${id}-label`, run(name), '{board.color.muted}')}
          </Frame>`;

const agentPoint = (body: string, i: number) =>
  `<Frame id="agt-point-${i}" name="Point" x={0} y={0} w={${AGENT_LOG_W}} h={18} sizeW="fill" wSizing="fixed" fill={[]} layout="row" align="center" gap={8} padding={[0, 0, 0, 2]} clip={false}>
            <Ellipse id="agt-point-${i}-dot" name="Bullet" x={0} y={0} w={4} h={4} fill="{board.color.ink}" />
            ${chatText(`agt-point-${i}-text`, run(body), '{board.color.ink}')}
          </Frame>`;

/** The agent's chat, and the Layers panel it filled beside it. */
export function agentBody() {
  const reply = `<p>Added ${strong('Pricing')}. Three plans built from your Lumen colour and type tokens, with Pro highlighted.</p>`;
  return `<Frame id="agt-body" name="Body" x={0} y={0} w={${AGENT_CHAT_W + 16 + 240}} h={420} wSizing="hug" fill={[]} layout="row" align="start" gap={16} padding={0} clip={false}>
      <Frame id="agt-chat" name="Agent" x={0} y={0} w={${AGENT_CHAT_W}} h={400} ${RAISED} radius="{board.radius.card}" layout="column" gap={0} padding={0} wSizing="fixed" hSizing="hug" clip={true}>
        <Frame id="agt-log" name="Conversation" x={0} y={0} w={${AGENT_CHAT_W}} h={300} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={14} padding={[16, 16, 14, 16]} clip={false}>
          <Frame id="agt-ask-row" name="Prompt" x={0} y={0} w={${AGENT_LOG_W}} h={34} sizeW="fill" wSizing="fixed" fill={[]} layout="row" justify="end" gap={0} padding={0} clip={false}>
            <Frame id="agt-ask" name="Message" x={0} y={0} w={${AGENT_ASK_W}} h={34} fill="{board.color.field}" radius="{board.radius.card}" layout="column" gap={0} padding={[8, 12, 8, 12]} wSizing="fixed" hSizing="hug" clip={false}>
              ${text('agt-ask-text', 'Text', { size: '{board.size.ui}', weight: REGULAR, fill: '{board.color.ink}', width: AGENT_ASK_W - 24 }, run(LUMEN_PROMPT), ' sizeW="fill" autoResize="auto-height" lineHeight="{board.leading.chat}"')}
            </Frame>
          </Frame>
          <Frame id="agt-activity" name="Activity" x={0} y={0} w={${AGENT_LOG_W}} h={60} fill={[]} layout="column" gap={4} padding={0} clip={false}>
            <Frame id="agt-worked" name="Worked for" x={0} y={0} w={140} h={18} fill={[]} layout="row" align="center" gap={6} padding={0} clip={false}>
              ${chatText('agt-worked-label', run('Worked for'), '{board.color.muted}')}
              <Frame id="agt-worked-time" name="Time" x={0} y={0} w={40} h={16} fill="{board.color.field}" radius="{board.radius.field}" layout="row" align="center" gap={0} padding={[2, 6, 2, 6]} clip={false}>
                ${label('agt-worked-time-label', run('1m 12s'), '{board.size.tiny}', '{board.color.subtle}', REGULAR)}
              </Frame>
            </Frame>
            <Frame id="agt-steps" name="Steps" x={0} y={0} w={200} h={40} fill={[]} layout="column" gap={2} padding={[0, 0, 0, 4]} clip={false}>
              ${agentStep('agt-step-read', 'Reading page')}
              ${agentStep('agt-step-edit', 'Editing')}
            </Frame>
          </Frame>
          ${text('agt-reply', 'Reply', { size: '{board.size.ui}', weight: REGULAR, fill: '{board.color.ink}', width: AGENT_LOG_W }, reply, ' autoResize="auto-height" sizeW="fill" lineHeight="{board.leading.chat}"')}
          <Frame id="agt-points" name="Points" x={0} y={0} w={${AGENT_LOG_W}} h={62} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={4} padding={0} clip={false}>
            ${POINTS.map(agentPoint).join('\n            ')}
          </Frame>
          ${chatText('agt-changes', run('Show changes'), '{board.color.muted}')}
        </Frame>
        <Frame id="agt-composer-tray" name="Composer" x={0} y={0} w={${AGENT_CHAT_W}} h={86} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={0} padding={[0, 12, 12, 12]} clip={false}>
          <Frame id="agt-composer" name="Prompt box" x={0} y={0} w={${AGENT_CHAT_W - 24}} h={74} sizeW="fill" wSizing="fixed" ${RAISED} radius="{board.radius.tile}" layout="column" gap={10} padding={12} clip={false}>
            ${chatText('agt-placeholder', run('What do you want to create?'), '{board.color.faint}')}
            <Frame id="agt-actions" name="Actions" x={0} y={0} w={${AGENT_CHAT_W - 48}} h={24} sizeW="fill" wSizing="fixed" fill={[]} layout="row" justify="end" align="center" gap={10} padding={0} clip={false}>
              ${label('agt-model', run('Claude Opus 5.6'), '{board.size.small}', '{board.color.muted}', REGULAR)}
              <Frame id="agt-send" name="Send" x={0} y={0} w={24} h={24} fill="{board.color.ink}" radius="{board.radius.chip}" layout="row" justify="center" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={false}>
                ${icon('agt-send-icon', 'Arrow up', [10, 11], ICON.up, false, { stroke: '{board.color.card}', strokeWidth: 1.4 })}
              </Frame>
            </Frame>
          </Frame>
        </Frame>
      </Frame>
      ${layersPanel('agt-layers', AGENT_LAYERS, 240, 248)}
    </Frame>`;
}
