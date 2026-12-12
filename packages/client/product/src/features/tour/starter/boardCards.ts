import {
  HALFTONE_FLOW_ID,
  LIGHT_FIELD_ID,
  POINTER_LENS_ID,
} from './landingPrograms';
import { run, text } from './markup';
import { programFill } from './programKit';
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

const buttonStyles = (images: WelcomeImageKeys): ButtonStyle[] => [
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
    look: 'fill="{board.color.cobalt}"',
    ink: '{board.color.card}',
  },
  {
    key: 'shader',
    name: 'Shader',
    look: `fill={${imageFill(images.artCobalt)}} effects="{board.effect.glow}"`,
    ink: '{board.color.card}',
  },
  {
    key: 'arrow',
    name: 'Arrow',
    look: 'fill="{board.color.ink}"',
    ink: '{board.color.card}',
    arrow: true,
  },
];

function buttonKey({ key, name, look, ink, arrow }: ButtonStyle) {
  const id = `btn-${key}`;
  const end = arrow
    ? `<Frame id="${id}-end" name="Arrow" x={0} y={0} w={34} h={34} fill="{board.color.card}" radius="{board.radius.pill}" layout="row" justify="center" align="center" gap={0} padding={0} clip={false}>
            ${icon(
              `${id}-end-icon`,
              'Arrow icon',
              [14, 10],
              [
                [
                  [0.5, 5],
                  [13, 5],
                ],
                [
                  [9, 1],
                  [13, 5],
                  [9, 9],
                ],
              ],
              false,
              { stroke: '{board.color.ink}', strokeWidth: 1.4 },
            )}
          </Frame>`
    : '';
  return `<Variant id="${id}" name="${name}" variant={{"style":"${name}"}} x={0} y={0} w={246} h={156} ${RAISED} radius="{board.radius.key}" layout="column" justify="center" align="center" gap={0} padding={[12, 0, 0, 0]} wSizing="fixed" hSizing="fixed" clip={false}>
        ${text(`${id}-name`, 'Variant name', { size: '{board.size.ui}', weight: MEDIUM, fill: '{board.color.keyLabel}' }, run(name), ' absolute={true} x={16} y={14}')}
        <Frame id="${id}-button" name="Button" x={0} y={0} w={120} h={44} ${look} radius="{board.radius.pill}" layout="row" align="center" gap={8} padding={[0, ${arrow ? 5 : 24}, 0, 24]} hSizing="fixed" clip={true}>
          ${label(`${id}-label`, run('Start free', -1.5), '{board.size.button}', ink)}
          ${end}
        </Frame>
      </Variant>`;
}

export function componentsBody(images: WelcomeImageKeys) {
  const styles = buttonStyles(images);
  return `<Frame id="cmp-body" name="Body" x={0} y={0} w={804} h={378} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={6} padding={[0, 0, 0, 4]} clip={false}>
      ${frameName('cmp-name', 'Button', icon('cmp-name-icon', 'Component', [10, 10], ICON.component, true, { fill: '{board.color.component}' }), '{board.color.component}')}
      <ComponentSet id="btn-set" name="Button" x={0} y={0} w={796} h={356} axes={[{"id":"style","name":"Style","values":${JSON.stringify(styles.map((s) => s.name))},"defaultValue":"Pill"}]} defaultVariant="btn-pill" fill={[]} ${dashedStroke('set', '{board.color.component}', 1, [4, 3])} radius="{board.radius.chip}" layout="row" wrap={true} wrapGap={12} justify="end" gap={13} padding={16} wSizing="fixed" hSizing="fixed" clip={false}>
      ${styles.map(buttonKey).join('\n      ')}
      </ComponentSet>
    </Frame>`;
}

// ---- Lumen's plan card, the real one from the pricing page ----

/** The Starter plan in the `color` set's tokens, so a theme switches it whole. */
function themedPlan(id: string, theme?: string) {
  const themes = theme ? ` themes={{"mode":"${theme}"}}` : '';
  return `<Frame id="${id}" name="Starter"${themes} x={0} y={0} w={174} h={204} fill="{color.surface}" stroke="{color.line}" strokeWidth={1} strokeAlign="inside" radius="{board.radius.plan}" layout="column" gap={20} padding={16} wSizing="fixed" clip={true}>
          <Frame id="${id}-head" name="Heading" x={0} y={0} w={142} h={52} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={6} padding={0} clip={false}>
            ${label(`${id}-title`, run('Starter', -2), '{board.size.plan}', '{color.text}')}
            ${text(`${id}-desc`, 'Description', { size: '{board.size.layer}', weight: REGULAR, fill: '{color.muted}', width: 142 }, `<p>${run('For side projects and first experiments.', -0.5, 140)}</p>`, ' autoResize="auto-height" sizeW="fill"')}
          </Frame>
          <Frame id="${id}-price" name="Price" x={0} y={0} w={142} h={44} fill={[]} layout="row" align="baseline" gap={4} padding={0} clip={false}>
            ${label(`${id}-amount`, run('$0', -4), '{board.size.price}', '{color.text}')}
            ${label(`${id}-per`, run('/ month'), '{board.size.small}', '{color.muted}', REGULAR)}
          </Frame>
          <Frame id="${id}-cta" name="Button" x={0} y={0} w={142} h={32} sizeW="fill" wSizing="fixed" hSizing="fixed" fill={[]} stroke="{color.line}" strokeWidth={1} strokeAlign="inside" radius="{board.radius.pill}" layout="row" justify="center" align="center" gap={0} padding={0} clip={false}>
            ${label(`${id}-cta-label`, run('Start free'), '{board.size.ui}', '{color.text}')}
          </Frame>
        </Frame>`;
}

const swatch = (id: string, theme?: string) =>
  `<Frame id="${id}" name="Swatch"${theme ? ` themes={{"mode":"${theme}"}}` : ''} x={0} y={0} w={16} h={16} fill="{color.surface}" stroke="{board.color.swatch}" strokeWidth={1} strokeAlign="inside" radius="{board.radius.swatch}" clip={false} />`;

const wire = (id: string) =>
  `<Frame id="${id}" name="Binding" x={0} y={0} w={174} h={20} fill={[]} layout="row" justify="center" gap={0} padding={0} clip={false}>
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

// ---- 02 Tokens: one card in Light and Dark from the same tokens, and the token they bind ----

export function tokensBody() {
  const side = (id: string, name: string, theme?: string) =>
    `<Frame id="${id}" name="${name}" x={0} y={0} w={174} h={224} fill={[]} layout="column" gap={6} padding={0} clip={false}>
        ${frameName(`${id}-name`, name)}
        ${themedPlan(`${id}-plan`, theme)}
      </Frame>`;
  return `<Frame id="tok-body" name="Body" x={0} y={0} w={364} h={280} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={0} padding={0} clip={false}>
      <Frame id="tok-themes" name="Themes" x={0} y={0} w={364} h={224} fill={[]} layout="row" gap={16} padding={0} clip={false}>
        ${side('tok-light', 'Light')}
        ${side('tok-dark', 'Dark', 'dark')}
      </Frame>
      <Frame id="tok-wires" name="Bindings" x={0} y={0} w={364} h={20} fill={[]} layout="row" gap={16} padding={0} clip={false}>
        ${wire('tok-wire-light')}
        ${wire('tok-wire-dark')}
      </Frame>
      <Frame id="tok-row" name="color.surface" x={0} y={0} w={364} h={36} sizeW="fill" wSizing="fixed" hSizing="fixed" ${RAISED} radius="{board.radius.panel}" layout="row" align="center" gap={8} padding={[0, 12, 0, 12]} clip={false}>
        <Frame id="tok-row-icon" name="Token icon" x={0} y={0} w={14} h={14} fill={[]} clip={false}>
          <Frame id="tok-row-icon-a" name="Link" x={1} y={5} w={8} h={4} rotation={-45} fill={[]} stroke="{board.color.select}" strokeWidth={1.3} strokeAlign="center" radius="{board.radius.swatch}" clip={false} />
          <Frame id="tok-row-icon-b" name="Link" x={5} y={5} w={8} h={4} rotation={-45} fill={[]} stroke="{board.color.select}" strokeWidth={1.3} strokeAlign="center" radius="{board.radius.swatch}" clip={false} />
        </Frame>
        ${label('tok-row-name', run('color.surface'), '{board.size.ui}', '{board.color.ink}')}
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

export function autoLayoutBody(images: WelcomeImageKeys) {
  return `<Frame id="al-body" name="Body" x={0} y={0} w={364} h={256} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={6} padding={0} clip={false}>
      ${frameName('al-name', 'Plans', icon('al-name-icon', 'Auto layout', [11, 11], ICON.columns, true, { stroke: '{board.color.label}' }))}
      <Frame id="al-plans" name="Plans" x={0} y={0} w={364} h={236} sizeW="fill" wSizing="fixed" hSizing="fixed" fill="{board.color.card}" stroke="{board.color.hairline}" strokeWidth={1} strokeAlign="inside" layout="row" gap={12} padding={14} clip={false}>
        ${PLANS.map((plan) => compactPlan(plan, images)).join('\n        ')}
        ${gapMark('al-gap-1', 118)}
        ${gapMark('al-gap-2', 234)}
        ${badge('al-gap-1-size', '12', 115, 132)}
        ${badge('al-gap-2-size', '12', 231, 132)}
        ${selection('al-selection', 364, 236)}
        ${badge('al-size', '364 Fill × Hug', 137, 245)}
      </Frame>
    </Frame>`;
}

// ---- 04 GPU effects: the landing's three programs, live ----

const chip = (id: string, body: string) =>
  `<Frame id="${id}" name="Label" x={0} y={0} w={80} h={28} ${RAISED} radius="{board.radius.chip}" layout="row" align="center" gap={6} padding={[0, 10, 0, 10]} hSizing="fixed" clip={false}>
          ${body}
        </Frame>`;

function effectTile(
  id: string,
  name: string,
  fill: string,
  content: string,
  padding = '12',
) {
  return `<Frame id="${id}" name="${name}" x={0} y={0} w={256} h={372} fill={${fill}} stroke="{board.color.line}" strokeWidth={1} strokeAlign="inside" effects="{board.effect.raised}" radius="{board.radius.tile}" layout="column" gap={0} padding={${padding}} wSizing="fixed" hSizing="fixed" clip={true}>
        ${content}
      </Frame>`;
}

export function effectsBody() {
  const fills = effectTile(
    'fx-fills',
    'Fills',
    programFill(LIGHT_FIELD_ID, { bandSize: 50 }),
    `<Frame id="fx-fills-label" name="Label" x={0} y={0} w={60} h={28} fill={[]} layout="row" align="center" gap={0} padding={0} hSizing="fixed" clip={false}>
          ${label('fx-fills-name', run('Fills', -1), '{board.size.legend}', '{board.color.card}')}
        </Frame>`,
    '[12, 12, 12, 16]',
  );
  const motion = effectTile(
    'fx-motion',
    'Motion',
    programFill(HALFTONE_FLOW_ID),
    chip(
      'fx-motion-label',
      `${label('fx-motion-name', run('Motion', -1), '{board.size.legend}', '{board.color.ink}')}
          <Frame id="fx-motion-live" name="Live" x={0} y={0} w={30} h={16} fill="{board.color.live}" radius="{board.radius.pill}" layout="row" align="center" gap={0} padding={[2, 6, 2, 6]} clip={false}>
            ${label('fx-motion-live-label', run('Live'), '{board.size.tiny}', '{brand.color.cobalt}')}
          </Frame>`,
    ),
  );
  const interaction = effectTile(
    'fx-interaction',
    'Interaction',
    programFill(POINTER_LENS_ID, { rest: [0.47, 0.34], reach: 80 }),
    `${chip('fx-interaction-label', label('fx-interaction-name', run('Interaction', -1), '{board.size.legend}', '{board.color.ink}'))}
        <Frame id="fx-interaction-pointer" name="Pointer" x={120} y={128} w={18} h={20} absolute={true} fill={[]} clip={false}>
          ${icon('fx-interaction-pointer-arrow', 'Arrow', [16, 20], ICON.cursor, true, { fill: '{board.color.ink}', stroke: '{board.color.card}', strokeWidth: 1.4 })}
        </Frame>`,
  );
  return `<Frame id="fx-body" name="Body" x={0} y={0} w={804} h={372} sizeW="fill" wSizing="fixed" fill={[]} layout="row" gap={18} padding={0} clip={false}>
      ${fills}
      ${motion}
      ${interaction}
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

function layerRow({ name, depth, glyph, on }: LayerRow, i: number) {
  const id = `imp-layer-${i}`;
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

export function importBody(images: WelcomeImageKeys) {
  return `<Frame id="imp-body" name="Body" x={0} y={0} w={652} h={320} fill={[]} layout="row" align="start" gap={10} padding={[0, 0, 0, 4]} clip={false}>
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
      <Frame id="imp-layers" name="Layers" x={0} y={0} w={150} h={300} ${RAISED} radius="{board.radius.card}" layout="column" gap={0} padding={[6, 0, 6, 0]} wSizing="fixed" clip={true}>
        <Frame id="imp-layers-head" name="Header" x={0} y={0} w={150} h={28} sizeW="fill" wSizing="fixed" fill={[]} layout="row" gap={0} padding={[6, 12, 8, 12]} clip={false}>
          ${label('imp-layers-title', run('Layers'), '{board.size.layer}', '{board.color.ink}')}
        </Frame>
        ${LAYERS.map(layerRow).join('\n        ')}
      </Frame>
    </Frame>`;
}

// ---- 06 Export: the Hero frame and the format row ----

const FORMATS = ['PNG', 'JPG', 'SVG', 'PDF', 'MP4', 'HTML'] as const;

const formatChip = (format: string, i: number) => {
  const on = i === 0;
  const edge = on
    ? 'stroke="{board.color.ink}" strokeWidth={1.5}'
    : 'stroke="{board.color.edge}" strokeWidth={1}';
  return `<Frame id="exp-format-${i}" name="${format}" x={0} y={0} w={56} h={34} fill="{board.color.card}" ${edge} strokeAlign="inside" radius="{board.radius.chip}" layout="row" justify="center" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={false}>
          ${label(`exp-format-${i}-label`, run(format), '{board.size.ui}', on ? '{board.color.ink}' : '{board.color.subtle}')}
        </Frame>`;
};

export function exportBody(images: WelcomeImageKeys) {
  const link = (name: string) =>
    label(
      `exp-nav-${name.toLowerCase()}`,
      run(name),
      '{board.size.small}',
      '{board.color.onDarkSoft}',
      REGULAR,
    );
  return `<Frame id="exp-body" name="Body" x={0} y={0} w={560} h={330} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={6} padding={[0, 0, 0, 4]} clip={false}>
      ${frameName('exp-name', 'Hero', icon('exp-name-icon', 'Frame', [11, 11], ICON.frame, false, { stroke: '{board.color.label}' }))}
      <Frame id="exp-group" name="Hero and formats" x={0} y={0} w={552} h={274} fill={[]} layout="column" gap={16} padding={0} clip={false}>
        <Frame id="exp-hero" name="Hero" x={0} y={0} w={552} h={224} fill={${imageFill(images.artCobalt)}} layout="column" distribute="between" gap={0} padding={[18, 24, 54, 24]} wSizing="fixed" hSizing="fixed" clip={true}>
          <Frame id="exp-nav" name="Nav" x={0} y={0} w={504} h={24} sizeW="fill" wSizing="fixed" fill={[]} layout="row" align="center" gap={18} padding={0} clip={false}>
            ${label('exp-nav-brand', run('Lumen', -2), '{board.size.mini}', '{board.color.card}')}
            <Frame id="exp-nav-space" name="Space" x={0} y={0} w={10} h={1} sizeW="fill" fill={[]} clip={false} />
            ${['Product', 'Customers', 'Pricing', 'Docs'].map(link).join('\n            ')}
            <Frame id="exp-nav-go" name="Button" x={0} y={0} w={72} h={24} fill="{board.color.card}" radius="{board.radius.pill}" layout="row" align="center" gap={0} padding={[0, 12, 0, 12]} hSizing="fixed" clip={false}>
              ${label('exp-nav-go-label', run('Start free'), '{board.size.small}', '{board.color.ink}')}
            </Frame>
          </Frame>
          ${text('exp-headline', 'Headline', { size: '{board.size.hero}', weight: MEDIUM, fill: '{board.color.card}' }, `<p>${run('Simple pricing', -4, 102)}</p><p>${run('for growing teams.', -4, 102)}</p>`)}
        </Frame>
        <Frame id="exp-formats" name="Formats" x={0} y={0} w={366} h={34} fill={[]} layout="row" gap={6} padding={0} clip={false}>
          ${FORMATS.map(formatChip).join('\n          ')}
        </Frame>
      </Frame>
    </Frame>`;
}

// ---- MCP: a short Claude Code turn ----

const MONO = '{brand.font.mono}';

const termLine = (id: string, body: string, dot?: string, extra = '') => {
  const marker = dot
    ? `<Ellipse id="${id}-dot" name="Step" x={0} y={0} w={7} h={7} fill="${dot}" />`
    : '';
  return `<Frame id="${id}" name="Line" x={0} y={0} w={308} h={19} sizeW="fill" wSizing="fixed" fill={[]} layout="row" align="center" gap={8} padding={0} clip={false}${extra}>
          ${marker}
          ${text(`${id}-text`, 'Text', { size: '{board.size.ui}', weight: REGULAR, fill: '{board.color.card}', family: MONO, width: 290 }, body, ' sizeW="fill" autoResize="auto-height" truncate="ending" maxLines={1}')}
        </Frame>`;
};

const tint = (body: string, fill: string) =>
  `<span fill="${fill}">${body}</span>`;
const strong = (body: string) => `<span weight={600}>${body}</span>`;

export function mcpBody() {
  return `<Frame id="mcp-terminal" name="Claude Code" x={0} y={0} w={340} h={204} fill="{board.color.terminal}" stroke="{board.color.edge}" strokeWidth={1} strokeAlign="outside" effects="{board.effect.terminal}" radius="{board.radius.panel}" layout="column" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={true}>
      <Frame id="mcp-bar" name="Title bar" x={0} y={0} w={340} h={32} sizeW="fill" wSizing="fixed" hSizing="fixed" fill={[]} layout="row" align="center" gap={14} padding={[0, 12, 0, 12]} clip={false}>
        <Frame id="mcp-lights" name="Window controls" x={0} y={0} w={42} h={10} fill={[]} layout="row" gap={6} padding={0} clip={false}>
          ${[0, 1, 2].map((i) => `<Ellipse id="mcp-light-${i}" name="Control" x={0} y={0} w={10} h={10} fill="{board.color.terminalLights}" />`).join('\n          ')}
        </Frame>
        ${label('mcp-title', run('~/lumen · claude'), '{board.size.ui}', '{board.color.terminalMuted}', REGULAR)}
      </Frame>
      <Frame id="mcp-bar-edge" name="Divider" x={0} y={0} w={340} h={1} sizeW="fill" fill="{board.color.terminalLine}" clip={false} />
      <Frame id="mcp-turn" name="Turn" x={0} y={0} w={340} h={170} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={10} padding={16} clip={false}>
        ${termLine('mcp-prompt', `${tint('❯', '{board.color.terminalBlue}')} Design a pricing page for Lumen.`)}
        ${termLine('mcp-read', `${strong('crystal - read (MCP)')}${tint('(scope: "page")', '{board.color.terminalMuted}')}`, '{board.color.terminalBlue}')}
        <Frame id="mcp-edit-group" name="Edit" x={0} y={0} w={308} h={40} sizeW="fill" wSizing="fixed" fill={[]} layout="column" gap={3} padding={0} clip={false}>
          ${termLine('mcp-edit', `${strong('crystal - edit (MCP)')}${tint('(ops: [{"op":"insert", …}])', '{board.color.terminalMuted}')}`, '{board.color.terminalBlue}')}
          <Frame id="mcp-result" name="Result" x={0} y={0} w={308} h={19} sizeW="fill" wSizing="fixed" fill={[]} layout="row" align="center" gap={8} padding={[0, 0, 0, 20]} clip={false}>
            ${icon(
              'mcp-result-elbow',
              'Elbow',
              [8, 9],
              [
                [
                  [0.5, 0],
                  [0.5, 8.5],
                  [8, 8.5],
                ],
              ],
              false,
              { stroke: '{board.color.terminalFaint}', strokeWidth: 1 },
            )}
            ${text('mcp-result-text', 'Text', { size: '{board.size.ui}', weight: REGULAR, fill: '{board.color.terminalMuted}', family: MONO }, run('{"revision":2}'))}
          </Frame>
        </Frame>
        ${termLine('mcp-done', 'Added Pricing to Page 1.', '{board.color.card}')}
      </Frame>
    </Frame>`;
}
