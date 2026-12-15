/**
 * The hero canvas: an agent designs the landing page of Lumen, a made-up
 * design tool (the product the agent section prices), in the house style of
 * that pricing page: white, Inter, tight headlines, black pills and one
 * grainy card. The view never moves; the desktop page stands
 * from the start and the board fills up beside it: the mobile page section by
 * section, then three variants of the hero.
 *
 * Every item sits at a real size in world px (a desktop page is 1440 wide, a
 * phone 390), starts being made at `start` and is finished at `built` (scene
 * ms); one without them is there already. Its content is HTML; every `tile` arrives in turn while it is made.
 * `{{art:name}}` is the URL of one of ART, painted at build time by art.mjs.
 */

/** The imagery: smoke and a cobalt field, under grain. */
export const ART = {
  smoke: {
    width: 1200,
    height: 800,
    seed: 3,
    zoom: 0.8,
    warp: 2.2,
    grain: 0.16,
    stops: [
      [0, '#0b0b0d'],
      [0.4, '#1d1d21'],
      [0.52, '#5d5d64'],
      [0.58, '#9a9aa2'],
      [0.66, '#3a3a40'],
      [1, '#141417'],
    ],
  },
  cobalt: {
    width: 1200,
    height: 600,
    seed: 11,
    zoom: 1.4,
    warp: 1.6,
    grain: 0.3,
    stops: [
      [0, '#16309e'],
      [0.4, '#2443c4'],
      [0.55, '#4d68d8'],
      [0.7, '#2a49c9'],
      [1, '#1a36aa'],
    ],
  },
};

const MARK = `<svg class="lp-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 2.1a10 10 0 0 0 0 19.8z"/><path d="M13.5 2.1a10 10 0 0 1 0 19.8z"/></svg>`;
const lockup = (className = '') =>
  `<span class="lp-lockup ${className}">${MARK}<span>Lumen</span></span>`;
const art = (name) => `<img class="lp-art" src="{{art:${name}}}" alt="">`;
const tile = (className, inner = '') =>
  `<div class="tile ${className}">${inner}</div>`;
const button = (label, kind = '') =>
  `<span class="lp-button ${kind}">${label}</span>`;
const check = (label) =>
  `<li><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>${label}</li>`;

const HEADLINE = 'Design the screen<br>you meant.';
const SUB =
  'Describe it in one sentence. Lumen draws it on your canvas in real layers your team keeps editing.';

const nav = `<div class="lp-nav">${lockup()}<span class="lp-links"><span>Product</span><span>Customers</span><span>Pricing</span><span>Docs</span></span><span class="lp-actions">${button('Sign in', 'lp-ghost')}${button('Start free')}</span></div>`;

/** The product, as a window on the smoke: a screen being designed in Lumen. */
const app = `<div class="lp-app">
  <div class="lp-app-bar"><i></i><i></i><i></i><span></span></div>
  <div class="lp-app-body">
    <div class="lp-app-side">${'<span></span>'.repeat(9)}</div>
    <div class="lp-app-canvas">
      <div class="lp-board-card">
        <b>Pro</b><span>For teams shipping every week.</span><strong>$24</strong>${button('Start 14-day trial')}
      </div>
      <div class="lp-board-card lp-board-card-light">
        <b>Team</b><span>For many products.</span><strong>$48</strong>${button('Talk to us')}
      </div>
    </div>
    <div class="lp-app-side lp-app-props">${'<span></span>'.repeat(7)}</div>
  </div>
</div>`;

const LOGOS = `<span class="lp-logo lp-logo-1">◆ Northwind</span><span class="lp-logo lp-logo-2">halcyon</span><span class="lp-logo lp-logo-3">PARABOLA</span><span class="lp-logo lp-logo-4">● Kestrel</span><span class="lp-logo lp-logo-5">Oakline</span>`;

const FEATURES = [
  [
    'Describe it',
    'Write one sentence. The agent lays out the screen with your tokens and components.',
  ],
  [
    'Keep editing',
    'Everything it draws is a real frame, auto layout and text. Nothing to redraw.',
  ],
  [
    'Ship together',
    'Comments, versions and handoff live on the same canvas your team already uses.',
  ],
]
  .map(
    ([title, text], index) =>
      `<div class="lp-feature"><span class="lp-feature-icon">${['✦', '▢', '◎'][index]}</span><b>${title}</b><p>${text}</p></div>`,
  )
  .join('');

const plan = (name, line, price, per, cta, perks, className = '') =>
  `<div class="lp-plan ${className}">${className ? art('smoke') : ''}<b>${name}</b><span class="lp-plan-line">${line}</span><span class="lp-price"><strong>${price}</strong>${per}</span>${cta}<ul>${perks.map(check).join('')}</ul></div>`;
const PLANS = [
  plan(
    'Starter',
    'For side projects and first experiments.',
    '$0',
    '/ month',
    button('Start free', 'lp-ghost lp-wide'),
    ['3 projects', 'Up to 2 editors', 'Community support'],
  ),
  plan(
    'Pro',
    'For product teams shipping every week.',
    '$24',
    '/ editor / month',
    button('Start 14-day trial', 'lp-light lp-wide'),
    ['Unlimited projects', 'Shared components and tokens', 'Version history'],
    'lp-plan-pro',
  ),
  plan(
    'Team',
    'For organisations with many products.',
    '$48',
    '/ editor / month',
    button('Talk to us', 'lp-wide'),
    ['Everything in Pro', 'SSO and audit log', 'Priority support'],
  ),
].join('');

const footer = `<div class="lp-foot">${lockup('lp-small')}<span><span>Terms</span><span>Privacy</span><span>Status</span></span><span>© 2027 Lumen</span></div>`;

export const BOARD = [
  {
    id: 'desktop',
    name: 'Landing — Desktop',
    type: 'frame',
    box: [0, 0, 1440, 2800],
    html: `<div class="lp-page">
  ${tile('lp-s-nav', nav)}
  ${tile('lp-s-hero', `<h1>${HEADLINE}</h1><p>${SUB}</p><span class="lp-row">${button('Start free')}${button('Watch the film', 'lp-ghost')}</span>`)}
  ${tile('lp-s-product', `${art('smoke')}${app}`)}
  ${tile('lp-s-logos', `<span class="lp-caption">Trusted by product teams at</span><span class="lp-logos">${LOGOS}</span>`)}
  ${tile('lp-s-features', `<h2>One canvas for <span>everything your team ships.</span></h2><div class="lp-features">${FEATURES}</div>`)}
  ${tile('lp-s-pricing', `<h2 class="lp-center">Simple pricing<br>for growing teams.</h2><div class="lp-plans">${PLANS}</div>`)}
  ${tile('lp-s-cta', `<div class="lp-cta">${art('cobalt')}<b>Your next screen is one sentence away.</b>${button('Start free', 'lp-light')}</div>${footer}`)}
</div>`,
  },
  {
    id: 'mobile',
    name: 'Landing — Mobile',
    type: 'frame',
    box: [1560, 0, 390, 2800],
    start: 300,
    built: 6300,
    html: `<div class="lp-page lp-mobile">
  ${tile('lp-s-nav', `<div class="lp-nav">${lockup()}<span class="lp-menu"><i></i><i></i></span></div>`)}
  ${tile('lp-s-hero', `<h1>${HEADLINE}</h1><p>${SUB}</p>${button('Start free', 'lp-wide')}${button('Watch the film', 'lp-ghost lp-wide')}`)}
  ${tile('lp-s-product', `${art('smoke')}${app}`)}
  ${tile('lp-s-logos', `<span class="lp-caption">Trusted by product teams at</span><span class="lp-logos">${LOGOS}</span>`)}
  ${tile('lp-s-features', `<h2>One canvas for <span>everything your team ships.</span></h2><div class="lp-features">${FEATURES}</div>`)}
  ${tile('lp-s-pricing', `<h2>Simple pricing for growing teams.</h2><div class="lp-plans">${PLANS}</div>`)}
  ${tile('lp-s-cta', `<div class="lp-cta">${art('cobalt')}<b>Your next screen is one sentence away.</b>${button('Start free', 'lp-light')}</div>${footer}`)}
</div>`,
  },
  {
    id: 'hero-split',
    name: 'Hero — Split',
    type: 'frame',
    box: [2070, 0, 1440, 880],
    start: 2500,
    built: 5700,
    html: `<div class="lp-hero-split">
  ${tile('lp-v-nav', nav)}
  ${tile('lp-v-copy', `<h1>${HEADLINE}</h1><p>${SUB}</p>`)}
  ${tile('lp-v-buttons', `${button('Start free')}${button('Contact sales', 'lp-ghost')}`)}
  ${tile('lp-v-shot', `${art('smoke')}${app}`)}
</div>`,
  },
  {
    id: 'hero-dark',
    name: 'Hero — Smoke',
    type: 'frame',
    box: [2070, 960, 1440, 880],
    start: 3900,
    built: 7100,
    html: `<div class="lp-hero-dark">
  ${tile('lp-v-field', art('smoke'))}
  ${tile('lp-v-nav', nav)}
  ${tile('lp-v-copy', `<span class="lp-chip">New · Lumen 2.0</span><h1>${HEADLINE}</h1><p>${SUB}</p>`)}
  ${tile('lp-v-buttons', `${button('Start free', 'lp-light')}${button('Watch the film', 'lp-glass')}`)}
</div>`,
  },
  {
    id: 'hero-type',
    name: 'Hero — Editorial',
    type: 'frame',
    box: [2070, 1920, 1440, 880],
    start: 5300,
    built: 8500,
    html: `<div class="lp-hero-type">
  ${tile('lp-v-nav', nav)}
  ${tile('lp-v-copy', `<h1>Describe it.<br><span>Lumen designs it.</span></h1>`)}
  ${tile('lp-v-foot', `<p>${SUB}</p><span class="lp-row">${button('Start free')}${button('Contact sales', 'lp-ghost')}</span>`)}
  ${tile('lp-v-card', `${art('cobalt')}<code>“A pricing page with three plans, the middle one highlighted”</code>`)}
</div>`,
  },
];

/** The Layers tree, newest layer first, as the panel lists a page's roots. */
export const LAYERS = [...BOARD].reverse().flatMap((item) => [
  {
    id: item.id,
    name: item.name,
    type: item.type,
    parent: item.type === 'frame',
    expanded: Boolean(item.children),
  },
  ...(item.children ?? []).map((child) => ({
    ...child,
    depth: 1,
    of: item.id,
  })),
]);
