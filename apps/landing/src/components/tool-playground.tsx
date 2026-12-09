'use client';

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { CrystalMark } from './crystal-mark';
import { panelHitAt, syncEditorPanels } from './editor-panel-sync';
import { HeroMesh } from './hero-mesh';

/** Selection accent — the product's own selection blue (`--selection`). */
const SELECTION = '#2F5BFF';
/** Default shape fill — the empty-canvas watermark tint. */
const SHAPE_FILL = '#F2F3F5';

/** The saturated end of the hero gradient (cursor mesh palette). */
const PARTICLE_COLORS = [
  '#F79D6B',
  '#FDA191',
  '#F290A9',
  '#FDA6B9',
  '#F0C7E0',
  '#ECA36B',
] as const;
/** Over the gradient band the palette inverts to white, or it would vanish. */
const PARTICLE_COLORS_ON_GRADIENT = ['#FFFFFF'] as const;
/** Leaving the tool sprays ink — the inverse gesture of the colorful entry. */
const PARTICLE_COLORS_ON_EXIT = ['#0B0B0B'] as const;
const PARTICLES_PER_BURST = 13;
const BURST_LIFETIME_MS = 1100;
const BURST_COOLDOWN_MS = 250;
/** Entering this close to two edges at once counts as a corner (45° spray). */
const CORNER_ZONE_PX = 90;
/** Half-spread of a burst around its outward direction (±35°). */
const BURST_JITTER_RAD = (35 * Math.PI) / 180;

/** Below this a gesture is a CLICK — it selects/deselects, never draws. */
const DRAG_THRESHOLD = 4;
const MIN_RECT_SIZE = 2;

/** The canvas substrate the embedded snapshot leaves transparent — matches
    the snapshot's own surface color (`--app-surface-bg`, the page tab). */
const CANVAS_BG = '#FFFFFF';
/** The empty-canvas watermark tint (the product's `EmptyCanvasIntro`). */
const WATERMARK_COLOR = '#F2F3F5';

/**
 * Where the editor WINDOW sits inside the hero figure. The embedded snapshot
 * (public/editor-embed.html) fills the whole figure, so the window IS the
 * figure. This is the TOOL's boundary — crossing it sprays particles.
 */
const WINDOW_INSET = {
  left: '0%',
  top: '0%',
  right: '0%',
  bottom: '0%',
} as const;

/**
 * The CANVAS region inside that window — the snapshot's work surface:
 * inset(42px 0 6px 0) of its 1200×800 rendered viewport (42px titlebar row,
 * 6px bottom shell gutter; the side gutters are part of the canvas). The
 * floating panels and toolbar sit OVER this region inside the snapshot, so a
 * rect dragged under them slides beneath the real chrome exactly like on the
 * real canvas.
 */
const CANVAS_INSET_WITHIN_WINDOW = {
  left: '0%',
  top: '5.25%',
  right: '0%',
  bottom: '0.75%',
} as const;

/** The cursor glyph shapes (24×24 viewBox): the tool arrow (iconoir
    cursor-pointer, solid), the four-way move glyph, and the double-ended
    resize arrow. */
const GLYPH_PATHS = {
  arrow:
    'M7.92098 2.29951C6.93571 1.5331 5.5 2.23523 5.5 3.48349V20.4923C5.5 21.9145 7.2945 22.5382 8.17661 21.4226L12.3676 16.1224C12.6806 15.7267 13.1574 15.4958 13.6621 15.4958H20.5143C21.9425 15.4958 22.5626 13.6887 21.4353 12.8119L7.92098 2.29951Z',
  move: 'M12 1.5 L15.2 5.5 H13.2 V10.8 H18.5 V8.8 L22.5 12 L18.5 15.2 V13.2 H13.2 V18.5 H15.2 L12 22.5 L8.8 18.5 H10.8 V13.2 H5.5 V15.2 L1.5 12 L5.5 8.8 V10.8 H10.8 V5.5 H8.8 Z',
  resize: 'M1.5 12 L7 6.6 V9.8 H17 V6.6 L22.5 12 L17 17.4 V14.2 H7 V17.4 Z',
} as const;

/**
 * One cursor glyph, filled with the gradient BENEATH the page — a mask, not
 * a paint: the glyph's shape masks a copy of the hero gradient strip that is
 * kept aligned with the band's own viewport placement. The band paints the
 * 960×99 strip with cover+bottom over the full viewport, which is
 * height-dominant (`auto 100svh`, centered); repainting that exact placement
 * here, offset by the glyph's live viewport position (--cvx/--cvy from
 * moveCursor), makes the glyph read as a HOLE punched through to the
 * gradient. A white contour + soft shadow keep it legible on the canvas.
 */
function GradientGlyph({
  shape,
  hotspot,
  rotation = 0,
  live,
}: {
  shape: keyof typeof GLYPH_PATHS;
  hotspot: { x: number; y: number };
  rotation?: number;
  /** Mount the live shader copy only once the cursor has actually appeared —
      a WebGL context is unnecessary before the first interaction. */
  live: boolean;
}): JSX.Element {
  const d = GLYPH_PATHS[shape];
  const mask = `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='${d}'/></svg>`,
  )}")`;
  return (
    <div
      className='relative'
      style={{
        width: 22,
        height: 22,
        marginLeft: -hotspot.x,
        marginTop: -hotspot.y,
        transform: rotation ? `rotate(${rotation}deg)` : undefined,
        filter: 'drop-shadow(0 1px 2px rgba(11, 11, 11, 0.28))',
      }}
    >
      <div
        className='absolute inset-0'
        style={{
          backgroundImage: "url('/gradient-strip.jpg')",
          backgroundSize: 'auto 100svh',
          // 969.7svh = 100svh × (960 / 99): the strip's drawn width when its
          // 99px height covers the viewport, as the band draws it. Static
          // FALLBACK under the live layer below (no-WebGL2, first frame).
          backgroundPosition: `calc((100vw - 969.7svh) / 2 - var(--cvx, 50vw) + ${hotspot.x}px) calc(${hotspot.y}px - var(--cvy, 50svh))`,
          maskImage: mask,
          WebkitMaskImage: mask,
          maskSize: '100% 100%',
          WebkitMaskSize: '100% 100%',
        }}
      >
        {/* The LIVE gradient — the same animated shader the band runs, as a
            viewport-sized layer counter-positioned by the glyph's live
            viewport coords, so it stays screen-aligned while the glyph
            moves. The mask above clips it to the glyph's shape. Runs at a
            fraction of the band's resolution (soft noise upscaled into a
            22px glyph is indistinguishable), so the second instance costs
            little. */}
        {live ? (
          <div
            className='absolute'
            style={{
              width: '100vw',
              height: '100svh',
              left: `calc(${hotspot.x}px - var(--cvx, 50vw))`,
              top: `calc(${hotspot.y}px - var(--cvy, 50svh))`,
            }}
          >
            <HeroMesh maxPixelCount={100_000} />
          </div>
        ) : null}
      </div>
      <svg
        className='absolute inset-0'
        fill='none'
        height='22'
        viewBox='0 0 24 24'
        width='22'
        xmlns='http://www.w3.org/2000/svg'
      >
        <path d={d} stroke='#ffffff' strokeWidth='1.2' />
      </svg>
    </div>
  );
}

/**
 * The element base the "agent" swarm builds — what a drawn rect TURNS INTO.
 * Not a real agent: a few black cursors fly in and each applies one real
 * property edit (fill, corner radius, typed content) until the shape has
 * become the element its proportions suggest. That is the whole pitch
 * ("redefining the way you design"), staged.
 */
type ElementKind =
  | 'button'
  | 'input'
  | 'icon-button'
  | 'badge'
  | 'avatar'
  | 'card'
  | 'image'
  | 'heading';

type MiniIconId = 'search' | 'plus' | 'heart' | 'bell' | 'arrow';

/** Tiny stroke icons for the shadcn-style controls (search, icon buttons). */
function MiniIcon({
  icon,
  size,
}: {
  icon: MiniIconId;
  size: number;
}): JSX.Element {
  const paths: Record<MiniIconId, JSX.Element> = {
    search: (
      <>
        <circle cx='11' cy='11' r='7' />
        <path d='m20 20-3.5-3.5' />
      </>
    ),
    plus: <path d='M12 5v14M5 12h14' />,
    heart: (
      <path d='M12 20s-7-4.35-9.33-8.11C1.1 9.34 2.36 5.5 5.86 5.5c2.09 0 3.35 1.13 4.14 2.3.79-1.17 2.05-2.3 4.14-2.3 3.5 0 4.76 3.84 3.19 6.39C19 15.65 12 20 12 20Z' />
    ),
    bell: (
      <path d='M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9ZM10.3 21a2 2 0 0 0 3.4 0' />
    ),
    arrow: <path d='M5 12h14M13 6l6 6-6 6' />,
  };
  return (
    <svg
      fill='none'
      height={size}
      stroke='currentColor'
      strokeLinecap='round'
      strokeLinejoin='round'
      strokeWidth='2'
      viewBox='0 0 24 24'
      width={size}
      xmlns='http://www.w3.org/2000/svg'
    >
      {paths[icon]}
    </svg>
  );
}

/**
 * One concrete take on an element — the pools below are what makes every
 * build DIFFERENT: another button label, another card, a search bar
 * instead of a prompt. Builds rotate through their kind's pool.
 */
interface VariantSpec {
  /** Typed character-by-character (button label, placeholder, card title). */
  text?: string;
  /** Second line, placed whole (card description / stat label). */
  subtext?: string;
  /** Third line, placed whole (stat delta). */
  extra?: string;
  icon?: MiniIconId;
  layout?: 'media' | 'stat';
}

const VARIANTS: Record<ElementKind, readonly VariantSpec[]> = {
  button: [
    { text: 'Get started' },
    { text: 'Continue', icon: 'arrow' },
    { text: 'New project', icon: 'plus' },
    { text: 'Download' },
    { text: 'Sign up' },
  ],
  input: [
    { text: 'Describe your idea…' },
    { text: 'Search components…', icon: 'search' },
    { text: 'Email address' },
    { text: 'Search…', icon: 'search' },
  ],
  'icon-button': [
    { icon: 'plus' },
    { icon: 'heart' },
    { icon: 'bell' },
    { icon: 'search' },
  ],
  badge: [{ text: 'New' }, { text: 'Beta' }, { text: 'Pro' }, { text: 'v2.0' }],
  avatar: [{ text: 'CR' }, { text: 'AL' }, { text: 'MK' }, { text: 'JD' }],
  card: [
    {
      layout: 'media',
      text: 'Weekly analytics',
      subtext: 'Track your team’s progress',
    },
    {
      layout: 'stat',
      text: '$12,480',
      subtext: 'Monthly revenue',
      extra: '+12.4% from last month',
    },
    {
      layout: 'media',
      text: 'Spring collection',
      subtext: '12 new components',
    },
    {
      layout: 'stat',
      text: '2,341',
      subtext: 'Active users',
      extra: '+180 this week',
    },
    { layout: 'media', text: 'Design review', subtext: 'Thursday · 4:00 PM' },
  ],
  image: [{}],
  heading: [
    { text: 'Design without limits' },
    { text: 'Build faster' },
    { text: 'Ship beautiful products' },
    { text: 'Create together' },
  ],
};

/** Kinds whose text is TYPED by the agent (the rest place it whole). */
const TYPED_KINDS: ReadonlySet<ElementKind> = new Set([
  'button',
  'input',
  'card',
  'heading',
]);

const typedLength = (kind: ElementKind, spec: VariantSpec) =>
  TYPED_KINDS.has(kind) ? (spec.text?.length ?? 0) : 0;

/** Layer names the agent writes into the embed's own Layers panel. */
const ELEMENT_NAMES: Record<ElementKind, string> = {
  button: 'Button',
  input: 'Input',
  'icon-button': 'Icon button',
  badge: 'Badge',
  avatar: 'Avatar',
  card: 'Card',
  image: 'Image',
  heading: 'Heading',
};

/**
 * A build in progress: which property edits the swarm has already applied.
 * The rect renders FROM this — a half-built button is genuinely a gray
 * rect that has just turned black, not a crossfade between two pictures.
 */
interface BuildState {
  kind: ElementKind;
  /** WHICH take on the kind this build is (copy, icon, layout). */
  spec: VariantSpec;
  /** The fill (and border/shadow) edit landed. */
  fill: boolean;
  /** CURRENT corner radius in px — ramped step by step, like a designer
      dragging the corner-radius handle, not toggled. */
  radius: number;
  /** How many inner PARTS have been placed (card: image/title/subtitle,
      input: text field/send button, image: the icon). */
  parts: number;
  /** How many characters of the spec's text are typed so far. */
  typed: number;
  /** The swarm has left — the element is finished (drives the layer name). */
  done: boolean;
}

/** Where the radius ramp ENDS — shadcn/ui radii: `rounded-md` controls, a
    `rounded-xl` card, a full circle only for the avatar, nothing for text. */
function radiusTarget(kind: ElementKind, w: number, h: number): number {
  if (kind === 'avatar' || kind === 'badge')
    return Math.ceil(Math.min(w, h) / 2);
  if (kind === 'heading') return 0;
  if (kind === 'card') return 12;
  return 8;
}

const PART_COUNT: Record<ElementKind, number> = {
  button: 1,
  input: 1,
  'icon-button': 1,
  badge: 1,
  avatar: 1,
  card: 3,
  image: 1,
  heading: 1,
};

/**
 * The box an element WANTS, when the drawn one is off — what the sizing
 * agent drags the rect toward before the others style it. `null` = the
 * drawn box is fine. Only egregious boxes are corrected (an input drawn
 * 120px tall), never taste-adjusted, so the user's intent survives.
 */
function canonicalBox(
  kind: ElementKind,
  box: { x: number; y: number; w: number; h: number },
  bounds: { width: number; height: number },
): { x: number; y: number; w: number; h: number } | null {
  let { x, y, w, h } = box;
  if (kind === 'input') {
    if (h < 40 || h > 64) h = 48;
    w = Math.max(w, 280);
  } else if (kind === 'button') {
    if (h < 36 || h > 60) h = 44;
    w = Math.max(w, 150);
  } else if (kind === 'heading') {
    if (h < 32 || h > 88) h = clamp(h, 32, 88);
    w = Math.max(w, 240);
  } else if (kind === 'avatar' || kind === 'icon-button') {
    let size = Math.round((w + h) / 2);
    if (kind === 'icon-button') size = clamp(size, 32, 56);
    if (Math.abs(w - size) > 3 || Math.abs(h - size) > 3) {
      x += (w - size) / 2;
      y += (h - size) / 2;
      w = size;
      h = size;
    }
  } else if (kind === 'badge') {
    if (h < 18 || h > 28) h = 22;
    w = Math.max(w, 56);
  } else if (kind === 'card') {
    w = Math.max(w, 160);
    h = Math.max(h, 140);
  }
  w = Math.min(w, bounds.width);
  h = Math.min(h, bounds.height);
  x = clamp(x, 0, bounds.width - w);
  y = clamp(y, 0, bounds.height - h);
  const moved =
    Math.abs(x - box.x) > 3 ||
    Math.abs(y - box.y) > 3 ||
    Math.abs(w - box.w) > 3 ||
    Math.abs(h - box.h) > 3;
  return moved ? { x, y, w, h } : null;
}

const completedBuild = (
  kind: ElementKind,
  spec: VariantSpec,
  w: number,
  h: number,
): BuildState => ({
  kind,
  spec,
  fill: true,
  radius: radiusTarget(kind, w, h),
  parts: PART_COUNT[kind],
  typed: typedLength(kind, spec),
  done: true,
});

/** What the swarm already built next to the new rect (see neighborKind). */
interface ElementContext {
  above?: ElementKind;
  below?: ElementKind;
}

/**
 * What the proportions — and the NEIGHBORS — suggest, in surface px. The
 * context rules are the "intelligence": a strip drawn above an existing
 * button becomes the heading of that little composition; a big rect above
 * it becomes its media; a strip drawn under media becomes its CTA. Without
 * neighbors the plain proportion rules apply: a long flat strip is a
 * button, the same strip a bit taller an input, a small square an avatar,
 * anything card-shaped a card, extremes an image block.
 */
function classifyElement(
  w: number,
  h: number,
  context: ElementContext = {},
): ElementKind {
  const aspect = w / h;
  // Composition-aware first: what sits directly BELOW the new rect?
  if (context.below === 'button' || context.below === 'input') {
    if (aspect >= 2 && h <= 80) return 'heading';
    if (aspect >= 0.8) return 'image';
  }
  if (context.below === 'heading' && aspect >= 0.8 && h > 80) return 'image';
  // …and directly ABOVE it? Media wants a CTA under it.
  if (
    (context.above === 'image' || context.above === 'card') &&
    aspect >= 2 &&
    h <= 88
  ) {
    return 'button';
  }
  // Standalone proportion rules.
  if (h <= 30 && aspect >= 1.6 && aspect <= 6 && w <= 160) return 'badge';
  if (w <= 68 && h <= 68 && aspect > 0.7 && aspect < 1.4) return 'icon-button';
  if (aspect >= 2.4 && h <= 64) return 'button';
  if (aspect >= 2.4 && h <= 120) return 'input';
  if (aspect > 0.8 && aspect < 1.25 && w <= 140) return 'avatar';
  if (aspect >= 0.55 && aspect <= 1.9) return 'card';
  return 'image';
}

/**
 * The nearest BUILT element whose horizontal span overlaps the new rect's
 * by at least half, within a short vertical gap — the "directly above /
 * below" relation the context rules read.
 */
function neighborKind(
  rects: readonly RectState[],
  bounds: { width: number; height: number },
  box: { x: number; y: number; w: number; h: number },
  direction: 'above' | 'below',
): ElementKind | undefined {
  let best: { kind: ElementKind; gap: number } | undefined;
  for (const entry of rects) {
    if (!entry.build) continue;
    const ex = entry.x * bounds.width;
    const ey = entry.y * bounds.height;
    const ew = entry.w * bounds.width;
    const eh = entry.h * bounds.height;
    const overlap = Math.min(box.x + box.w, ex + ew) - Math.max(box.x, ex);
    if (overlap < Math.min(box.w, ew) * 0.5) continue;
    const gap =
      direction === 'below' ? ey - (box.y + box.h) : box.y - (ey + eh);
    if (gap < -8 || gap > 90) continue;
    if (!best || gap < best.gap) best = { kind: entry.build.kind, gap };
  }
  return best?.kind;
}

/** The rect's OWN box styling for a build's applied stages — the fill edit
    recolors (animated by the box's transition), the radius carries whatever
    value the ramp has reached so far. */
function buildStyle(build: BuildState | undefined): CSSProperties {
  const style: CSSProperties = { backgroundColor: SHAPE_FILL };
  if (!build) return style;
  // shadcn/ui zinc palette, 1:1: primary #18181b, border #e4e4e7,
  // muted #f4f4f5, shadow-xs.
  if (build.fill) {
    if (build.kind === 'button') {
      style.backgroundColor = '#18181b';
      style.boxShadow = '0 1px 2px 0 rgb(0 0 0 / 0.05)';
    }
    if (
      build.kind === 'input' ||
      build.kind === 'card' ||
      build.kind === 'icon-button'
    ) {
      style.backgroundColor = '#FFFFFF';
      style.border = '1px solid #e4e4e7';
      style.boxShadow = '0 1px 2px 0 rgb(0 0 0 / 0.05)';
    }
    if (
      build.kind === 'avatar' ||
      build.kind === 'image' ||
      build.kind === 'badge'
    ) {
      style.backgroundColor = '#f4f4f5';
    }
    // A heading is TEXT — its fill edit clears the placeholder gray.
    if (build.kind === 'heading') style.backgroundColor = 'transparent';
  }
  if (build.radius > 0) style.borderRadius = build.radius;
  return style;
}

/** A build's inner content: text typed character by character (with a live
    caret), or the card/image blocks popping in — sized by the rect's box. */
function BuildContent({
  build,
  h,
  w,
}: {
  build: BuildState;
  h: number;
  w: number;
}): JSX.Element | null {
  const { spec } = build;
  const text = TYPED_KINDS.has(build.kind) ? spec.text : undefined;
  const typing = !!text && build.typed > 0 && build.typed < text.length;
  const caret = typing ? (
    <span
      aria-hidden='true'
      className='inline-block w-px animate-pulse bg-current align-middle'
      style={{ height: '1.05em' }}
    />
  ) : null;
  const pop =
    'motion-safe:animate-[element-pop_0.3s_cubic-bezier(0.2,0.9,0.3,1.15)_both]';

  // shadcn/ui faces, 1:1: text-sm font-medium button, a plain bordered
  // input, semibold card title with muted description, muted placeholders.
  if (build.kind === 'button') {
    if (!text || build.typed === 0) return null;
    return (
      <div
        className='flex h-full w-full items-center justify-center gap-1.5 font-medium whitespace-nowrap text-white'
        style={{ fontSize: clamp(h * 0.32, 12, 15) }}
      >
        {spec.icon ? (
          <MiniIcon icon={spec.icon} size={clamp(h * 0.36, 13, 16)} />
        ) : null}
        {text.slice(0, build.typed)}
        {caret}
      </div>
    );
  }
  if (build.kind === 'input') {
    if (build.parts < 1) return null;
    return (
      <div
        className='flex h-full w-full items-center gap-2 px-3 text-[#71717a]'
        style={{ fontSize: clamp(h * 0.3, 12, 14) }}
      >
        {spec.icon ? (
          <span className={`flex-none ${pop}`}>
            <MiniIcon icon={spec.icon} size={clamp(h * 0.36, 14, 16)} />
          </span>
        ) : null}
        <span className='truncate'>
          {text?.slice(0, build.typed)}
          {caret}
        </span>
      </div>
    );
  }
  if (build.kind === 'icon-button') {
    if (build.parts < 1 || !spec.icon) return null;
    return (
      <div
        className={`flex h-full w-full items-center justify-center text-[#18181b] ${pop}`}
      >
        <MiniIcon
          icon={spec.icon}
          size={clamp(Math.min(w, h) * 0.45, 14, 22)}
        />
      </div>
    );
  }
  if (build.kind === 'badge') {
    if (build.parts < 1) return null;
    return (
      <div
        className={`flex h-full w-full items-center justify-center font-medium whitespace-nowrap text-[#18181b] ${pop}`}
        style={{ fontSize: clamp(h * 0.52, 10, 12) }}
      >
        {spec.text}
      </div>
    );
  }
  if (build.kind === 'avatar') {
    if (build.parts < 1) return null;
    return (
      <div
        className={`flex h-full w-full items-center justify-center font-medium text-[#71717a] ${pop}`}
        style={{ fontSize: clamp(Math.min(w, h) * 0.34, 11, 26) }}
      >
        {spec.text}
      </div>
    );
  }
  if (build.kind === 'card') {
    if (build.parts < 1) return null;
    // Each inner element is PLACED by its own agent click, in order — and
    // the copy is REAL text from the variant: a media card types its title,
    // a stat card its value.
    if (spec.layout === 'stat') {
      return (
        <div className='flex h-full w-full flex-col justify-center gap-[3%] p-[8%]'>
          <div
            className='flex-none truncate font-semibold tracking-tight text-[#09090b]'
            style={{ fontSize: clamp(h * 0.19, 16, 30) }}
          >
            {text?.slice(0, build.typed)}
            {caret}
          </div>
          {build.parts >= 2 ? (
            <div
              className={`flex-none truncate text-[#71717a] ${pop}`}
              style={{ fontSize: clamp(h * 0.085, 11, 14) }}
            >
              {spec.subtext}
            </div>
          ) : null}
          {build.parts >= 3 ? (
            <div
              className={`flex-none truncate font-medium text-[#16a34a] ${pop}`}
              style={{ fontSize: clamp(h * 0.075, 10, 13) }}
            >
              {spec.extra}
            </div>
          ) : null}
        </div>
      );
    }
    return (
      <div className='flex h-full w-full flex-col gap-[4%] p-[7%]'>
        <div className={`w-full grow rounded-lg bg-[#f4f4f5] ${pop}`} />
        {build.parts >= 2 ? (
          <div
            className='flex-none truncate font-semibold tracking-tight text-[#09090b]'
            style={{ fontSize: clamp(h * 0.085, 12, 18) }}
          >
            {text?.slice(0, build.typed)}
            {caret}
          </div>
        ) : null}
        {build.parts >= 3 ? (
          <div
            className={`flex-none truncate text-[#71717a] ${pop}`}
            style={{ fontSize: clamp(h * 0.062, 10, 14) }}
          >
            {spec.subtext}
          </div>
        ) : null}
      </div>
    );
  }
  if (build.kind === 'heading') {
    if (!text || build.typed === 0) return null;
    return (
      <div
        className='flex h-full w-full items-center font-semibold tracking-tight whitespace-nowrap text-[#09090b]'
        style={{ fontSize: clamp(h * 0.62, 14, 44) }}
      >
        {text.slice(0, build.typed)}
        {caret}
      </div>
    );
  }
  if (build.kind === 'image') {
    if (build.parts < 1) return null;
    const size = clamp(Math.min(w, h) * 0.32, 18, 44);
    return (
      <div className='flex h-full w-full items-center justify-center text-[#a1a1aa]'>
        <svg
          className='motion-safe:animate-[element-pop_0.3s_cubic-bezier(0.2,0.9,0.3,1.15)_both]'
          fill='none'
          height={size}
          stroke='currentColor'
          strokeWidth='1.5'
          viewBox='0 0 24 24'
          width={size}
          xmlns='http://www.w3.org/2000/svg'
        >
          <path d='M21 3.6v16.8a.6.6 0 0 1-.6.6H3.6a.6.6 0 0 1-.6-.6V3.6a.6.6 0 0 1 .6-.6h16.8a.6.6 0 0 1 .6.6Z' />
          <path
            d='m3 16 7-3 11 5'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
          <path d='M16 10a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z' />
        </svg>
      </div>
    );
  }
  // avatar — fill + radius say everything.
  return null;
}

/** The AGENT's cursor: the same tool arrow, in solid ink — reads instantly
    as "someone else is working here", like a collaborator cursor. */
function AgentGlyph(): JSX.Element {
  return (
    <div
      className='relative'
      style={{
        width: 22,
        height: 22,
        marginLeft: -5,
        marginTop: -2,
        filter: 'drop-shadow(0 1px 2px rgba(11, 11, 11, 0.3))',
      }}
    >
      <svg
        fill='none'
        height='22'
        viewBox='0 0 24 24'
        width='22'
        xmlns='http://www.w3.org/2000/svg'
      >
        <path
          d={GLYPH_PATHS.arrow}
          fill='#0B0B0B'
          stroke='#ffffff'
          strokeWidth='1.2'
        />
      </svg>
    </div>
  );
}

type HandleId = 'nw' | 'n' | 'ne' | 'w' | 'e' | 'sw' | 's' | 'se';

/** Corner + edge-midpoint handles, like the product's selection frame. */
const HANDLES: readonly { id: HandleId; className: string }[] = [
  { id: 'nw', className: '-top-1 -left-1' },
  { id: 'n', className: '-top-1 left-1/2 -translate-x-1/2' },
  { id: 'ne', className: '-top-1 -right-1' },
  { id: 'w', className: 'top-1/2 -left-1 -translate-y-1/2' },
  { id: 'e', className: 'top-1/2 -right-1 -translate-y-1/2' },
  { id: 'sw', className: '-bottom-1 -left-1' },
  { id: 's', className: '-bottom-1 left-1/2 -translate-x-1/2' },
  { id: 'se', className: '-bottom-1 -right-1' },
];

/** Which axes a handle drives: edges resize one axis, corners both. */
function handleAxis(handle: HandleId): 'both' | 'x' | 'y' {
  if (handle === 'n' || handle === 's') return 'y';
  if (handle === 'e' || handle === 'w') return 'x';
  return 'both';
}

/** What the tool cursor shows: the arrow, a move glyph, or a resize arrow. */
type CursorKind = 'default' | 'move' | 'ew' | 'ns' | 'nwse' | 'nesw';

const RESIZE_CURSOR_BY_HANDLE: Record<HandleId, CursorKind> = {
  e: 'ew',
  w: 'ew',
  n: 'ns',
  s: 'ns',
  nw: 'nwse',
  se: 'nwse',
  ne: 'nesw',
  sw: 'nesw',
};

/** The ↔ glyph turned to match its handle's direction. */
const RESIZE_CURSOR_ROTATION: Record<CursorKind, number> = {
  default: 0,
  move: 0,
  ew: 0,
  ns: 90,
  nwse: 45,
  nesw: 135,
};

interface RectState {
  id: number;
  /** Geometry in fractions of the surface, so it tracks responsive resizes. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Box in CSS px at last commit — what the badge and inspector show. */
  labelX: number;
  labelY: number;
  labelW: number;
  labelH: number;
  /** Written by the agent swarm: the element build in progress / done. */
  build?: BuildState;
}

/** One staged swarm visit: each cursor flies in, clicks, applies its edit. */
interface AgentJob {
  rectId: number;
  kind: ElementKind;
  /** The variant being built (copy, icon, layout). */
  spec: VariantSpec;
  /** The surface's offset inside the WINDOW (the cursors' layer). */
  ox: number;
  oy: number;
  /** The box as DRAWN, in surface px. */
  drawn: { x: number; y: number; w: number; h: number };
  /** The box the element should END at — the sizing agent's target. */
  final: { x: number; y: number; w: number; h: number };
}

interface Particle {
  dx: number;
  dy: number;
  size: number;
  color: string;
  durationMs: number;
  delayMs: number;
}

interface Burst {
  id: number;
  x: number;
  y: number;
  particles: readonly Particle[];
}

type Gesture =
  | {
      kind: 'create';
      pointerId: number;
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
    }
  | {
      kind: 'move';
      pointerId: number;
      rectId: number;
      grabDX: number;
      grabDY: number;
    }
  | {
      kind: 'resize';
      pointerId: number;
      rectId: number;
      axis: 'both' | 'x' | 'y';
      cursor: CursorKind;
      anchorX: number;
      anchorY: number;
      /** The box at gesture start — the fixed axis keeps these values. */
      startX: number;
      startY: number;
      startW: number;
      startH: number;
    };

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * The outward direction of the edge the cursor crossed, as an angle: a side
 * entry sprays sideways, a top entry upward — and an entry within the corner
 * zone of TWO edges averages their normals, i.e. a 45° spray. Averaged as
 * vectors so the left+top pair does not wrap around the ±π seam.
 */
function entryAngle(
  x: number,
  y: number,
  width: number,
  height: number,
): number {
  const edges = [
    { distance: y, angle: -Math.PI / 2 }, // top → up
    { distance: width - x, angle: 0 }, // right → right
    { distance: height - y, angle: Math.PI / 2 }, // bottom → down
    { distance: x, angle: Math.PI }, // left → left
  ].sort((a, b) => a.distance - b.distance);
  const [nearest, second] = edges as [(typeof edges)[0], (typeof edges)[0]];
  if (second.distance < CORNER_ZONE_PX) {
    const vx = Math.cos(nearest.angle) + Math.cos(second.angle);
    const vy = Math.sin(nearest.angle) + Math.sin(second.angle);
    return Math.atan2(vy, vx);
  }
  return nearest.angle;
}

function makeBurst(
  id: number,
  x: number,
  y: number,
  baseAngle: number,
  colors: readonly string[],
): Burst {
  return {
    id,
    x,
    y,
    particles: Array.from({ length: PARTICLES_PER_BURST }, (_, index) => {
      const angle = baseAngle + (Math.random() - 0.5) * 2 * BURST_JITTER_RAD;
      const speed = 30 + Math.random() * 66;
      return {
        dx: Math.cos(angle) * speed,
        dy: Math.sin(angle) * speed,
        size: 3 + Math.random() * 4,
        color: colors[index % colors.length]!,
        durationMs: 480 + Math.random() * 420,
        delayMs: Math.random() * 120,
      };
    }),
  };
}

/**
 * The hero easter egg, scoped to the pictured editor's CANVAS: over it the
 * native cursor hands over to the tool's cursor, and the left button behaves
 * like the product's rect tool — a DRAG draws a rectangle, and MORE of them:
 * every empty-canvas drag adds another. Drag a body to move that rect, drag
 * a handle to resize the selected one; a plain click on empty canvas only
 * deselects, never draws. Crossing the tool's edge sprays particles.
 */
export function ToolPlayground(): JSX.Element {
  const boundaryRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLDivElement>(null);
  const draftBadgeRef = useRef<HTMLSpanElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const nextIdRef = useRef(1);
  const nextRectIdRef = useRef(1);
  const lastBurstAtRef = useRef(0);
  const burstTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  /** One slot per swarm cursor, keyed `rectId:index` — several jobs run at
      once, each with its own crew (outer = flight, inner = the click dip). */
  const agentNodesRef = useRef(new Map<string, HTMLDivElement>());
  const agentPressRef = useRef(new Map<string, HTMLDivElement>());
  /** Jobs already started + their cancelers (unmount-only teardown). */
  const startedJobsRef = useRef(new Set<number>());
  const jobCancelsRef = useRef(new Map<number, () => void>());
  /** Per-kind rotation through VARIANTS, so each build looks different. */
  const variantCursorRef = useRef<Partial<Record<ElementKind, number>>>({});

  const [rects, setRects] = useState<readonly RectState[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [agentJobs, setAgentJobs] = useState<readonly AgentJob[]>([]);
  const [bursts, setBursts] = useState<readonly Burst[]>([]);
  const [cursorKind, setCursorKind] = useState<CursorKind>('default');
  /** Flips on the first real pointer move over the canvas — gates the
      cursor's live-shader copy so its WebGL init never lands at page load. */
  const [cursorLive, setCursorLive] = useState(false);

  useEffect(() => {
    const timers = burstTimersRef.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  /** The snapshot iframe next to us in the figure — the REAL editor panels
      live inside it, and the playground drives them (same-origin, static
      document, scripts stripped). */
  const embedFrame = () =>
    boundaryRef.current
      ?.closest('figure')
      ?.querySelector<HTMLIFrameElement>('iframe[data-editor-chrome]') ?? null;

  const embedDocument = () => {
    try {
      return embedFrame()?.contentDocument ?? null;
    } catch {
      return null;
    }
  };

  /** Mirror the rects into the embed's own Layers panel + Inspector — on
      every state change, and again when the iframe (re)loads. */
  useEffect(() => {
    const apply = () => {
      const doc = embedDocument();
      if (!doc) return;
      const named = rects.map((entry) => ({
        ...entry,
        name: entry.build?.done ? ELEMENT_NAMES[entry.build.kind] : undefined,
      }));
      syncEditorPanels(doc, named, selectedId, SHAPE_FILL);
    };
    apply();
    const frame = embedFrame();
    frame?.addEventListener('load', apply);
    return () => frame?.removeEventListener('load', apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rects, selectedId]);

  /** Where the pointer sits in the embed's DESIGN space (the iframe lays out
      unscaled at 1200px wide), for hit-testing the real panels. */
  const panelHit = (event: ReactPointerEvent) => {
    const doc = embedDocument();
    const figure = boundaryRef.current?.getBoundingClientRect();
    if (!doc || !figure || figure.width === 0) return null;
    const scale = figure.width / 1200;
    return panelHitAt(
      doc,
      (event.clientX - figure.left) / scale,
      (event.clientY - figure.top) / scale,
    );
  };

  const boundsOf = (element: HTMLElement | null) => {
    const bounds = element?.getBoundingClientRect();
    if (!bounds || bounds.width === 0 || bounds.height === 0) return null;
    return bounds;
  };

  const surfaceBounds = () => boundsOf(surfaceRef.current);

  const localPointIn = (
    element: HTMLElement | null,
    event: ReactPointerEvent,
  ) => {
    const bounds = boundsOf(element);
    if (!bounds) return null;
    return {
      x: clamp(event.clientX - bounds.left, 0, bounds.width),
      y: clamp(event.clientY - bounds.top, 0, bounds.height),
      width: bounds.width,
      height: bounds.height,
    };
  };

  const localPoint = (event: ReactPointerEvent) =>
    localPointIn(surfaceRef.current, event);

  const moveCursor = (event: ReactPointerEvent) => {
    // Measured against the WINDOW, not the canvas: the tool's cursor takes
    // over for the whole pictured editor, chrome included — over a panel it
    // is the plain arrow, exactly like inside the product.
    const point = localPointIn(boundaryRef.current, event);
    const cursor = cursorRef.current;
    if (!point || !cursor) return;
    if (!cursorLive) setCursorLive(true);
    cursor.style.opacity = '1';
    // The glyph's own hotspot offset (arrow tip / crosshair centre) is
    // applied per glyph in render; this wrapper rides the raw pointer.
    cursor.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;
    // The glyph's VIEWPORT position, for the see-through gradient fill: the
    // masked copy of the gradient strip inside the glyph is repositioned so
    // it stays aligned with the band painted beneath the page.
    cursor.style.setProperty('--cvx', `${event.clientX}px`);
    cursor.style.setProperty('--cvy', `${event.clientY}px`);

    // What the cursor shows follows the gesture in flight, else whatever the
    // pointer is over — a handle, the rect's body, or empty canvas.
    const gesture = gestureRef.current;
    let kind: CursorKind = 'default';
    if (gesture?.kind === 'move') {
      kind = 'move';
    } else if (gesture?.kind === 'resize') {
      kind = gesture.cursor;
    } else {
      const target = event.target as HTMLElement;
      const handle = target
        .closest?.('[data-handle]')
        ?.getAttribute('data-handle') as HandleId | null | undefined;
      if (handle) kind = RESIZE_CURSOR_BY_HANDLE[handle];
      else if (target.closest?.('[data-playground-rect]')) kind = 'move';
    }
    setCursorKind(kind);
  };

  /**
   * A spray of particles shooting outward from the point where the cursor
   * crossed the TOOL WINDOW's edge (not the canvas — the window is what the
   * user sees themselves entering). Shared by entering and leaving — only
   * the palette differs.
   */
  const spawnBurst = (
    event: ReactPointerEvent<HTMLDivElement>,
    colors: readonly string[],
  ) => {
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = Date.now();
    if (reduceMotion || now - lastBurstAtRef.current < BURST_COOLDOWN_MS)
      return;
    lastBurstAtRef.current = now;
    const point = localPointIn(boundaryRef.current, event);
    if (!point) return;
    const burst = makeBurst(
      nextIdRef.current++,
      point.x,
      point.y,
      entryAngle(point.x, point.y, point.width, point.height),
      colors,
    );
    setBursts((existing) => [...existing, burst]);
    const timer = setTimeout(() => {
      burstTimersRef.current.delete(timer);
      setBursts((existing) => existing.filter((b) => b.id !== burst.id));
    }, BURST_LIFETIME_MS);
    burstTimersRef.current.add(timer);
  };

  /** The cursor crossing INTO the tool: gradient colors (white over the preview background).
      Fires on the WINDOW boundary; moving deeper into the canvas (a child)
      does not re-fire enter/leave. */
  const handleToolEnter = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previewBounds = boundaryRef.current
      ?.closest('[data-hero-visual]')
      ?.getBoundingClientRect();
    const overGradient =
      previewBounds !== undefined &&
      event.clientX >= previewBounds.left &&
      event.clientX <= previewBounds.right &&
      event.clientY >= previewBounds.top &&
      event.clientY <= previewBounds.bottom;
    spawnBurst(
      event,
      overGradient ? PARTICLE_COLORS_ON_GRADIENT : PARTICLE_COLORS,
    );
    moveCursor(event);
  };

  /** …and crossing OUT of the window: the same spray, in ink black — and
      the tool cursor hands back to the native one. */
  const handleToolLeave = (event: ReactPointerEvent<HTMLDivElement>) => {
    spawnBurst(event, PARTICLE_COLORS_ON_EXIT);
    if (cursorRef.current) cursorRef.current.style.opacity = '0';
  };

  const paintDraft = (gesture: Extract<Gesture, { kind: 'create' }>) => {
    const draft = draftRef.current;
    const badge = draftBadgeRef.current;
    if (!draft) return;
    const x = Math.min(gesture.startX, gesture.lastX);
    const y = Math.min(gesture.startY, gesture.lastY);
    const w = Math.abs(gesture.lastX - gesture.startX);
    const h = Math.abs(gesture.lastY - gesture.startY);
    const visible = w >= DRAG_THRESHOLD || h >= DRAG_THRESHOLD;
    draft.style.display = visible ? 'block' : 'none';
    draft.style.left = `${x}px`;
    draft.style.top = `${y}px`;
    draft.style.width = `${w}px`;
    draft.style.height = `${h}px`;
    if (badge) badge.textContent = `${Math.round(w)} × ${Math.round(h)}`;
  };

  /** px box → the fractional fields every commit writes. */
  const rectFields = (
    x: number,
    y: number,
    w: number,
    h: number,
    bounds: DOMRect,
  ) => ({
    x: x / bounds.width,
    y: y / bounds.height,
    w: w / bounds.width,
    h: h / bounds.height,
    labelX: Math.round(x),
    labelY: Math.round(y),
    labelW: Math.round(w),
    labelH: Math.round(h),
  });

  const addRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    bounds: DOMRect,
  ) => {
    const id = nextRectIdRef.current++;
    setRects((list) => [...list, { id, ...rectFields(x, y, w, h, bounds) }]);
    setSelectedId(id);
    return id;
  };

  const patchRect = (id: number, patch: Partial<RectState>) => {
    setRects((list) =>
      list.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    );
  };

  const patchBuild = (id: number, up: (build: BuildState) => BuildState) => {
    setRects((list) =>
      list.map((entry) =>
        entry.id === id && entry.build
          ? { ...entry, build: up(entry.build) }
          : entry,
      ),
    );
  };

  /**
   * The staged SWARM. Each cursor owns one property edit — the first
   * recolors the shape, the second rounds its corners, the third types the
   * content — arriving staggered so the build reads as teamwork, not as one
   * scripted crossfade. One job at a time: a new drag replaces a running
   * one (its animations cancel via the effect's cleanup). Where motion
   * cannot run (reduced-motion, no WAAPI), every edit lands instantly: the
   * theater is optional, the result is not.
   */
  const runAgentJob = (job: AgentJob): (() => void) => {
    const removeJob = () => {
      jobCancelsRef.current.delete(job.rectId);
      setAgentJobs((list) =>
        list.filter((entry) => entry.rectId !== job.rectId),
      );
    };
    const cursorAt = (index: number) =>
      agentNodesRef.current.get(`${job.rectId}:${index}`);
    const pressAt = (index: number) =>
      agentPressRef.current.get(`${job.rectId}:${index}`);
    const surface = boundsOf(surfaceRef.current);
    const needsResize =
      job.final.x !== job.drawn.x ||
      job.final.y !== job.drawn.y ||
      job.final.w !== job.drawn.w ||
      job.final.h !== job.drawn.h;
    const applyFinalBox = () => {
      if (needsResize && surface) {
        patchRect(
          job.rectId,
          rectFields(
            job.final.x,
            job.final.y,
            job.final.w,
            job.final.h,
            surface,
          ),
        );
      }
    };
    const finishInstantly = () => {
      applyFinalBox();
      patchRect(job.rectId, {
        build: completedBuild(job.kind, job.spec, job.final.w, job.final.h),
      });
      removeJob();
    };

    const bounds = boundsOf(boundaryRef.current);
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const firstCursor = cursorAt(0);
    if (
      !bounds ||
      reduceMotion ||
      !firstCursor ||
      typeof firstCursor.animate !== 'function'
    ) {
      finishInstantly();
      return () => {};
    }

    const timers: ReturnType<typeof setTimeout>[] = [];
    const animations: Animation[] = [];
    let cancelled = false;
    const play = (
      target: HTMLElement,
      frames: Keyframe[],
      options: KeyframeAnimationOptions,
    ) => {
      const animation = target.animate(frames, {
        fill: 'forwards',
        ...options,
      });
      animations.push(animation);
      return animation;
    };
    const at = (x: number, y: number) => `translate3d(${x}px, ${y}px, 0)`;
    const later = (delay: number, fn: () => void) =>
      timers.push(setTimeout(() => !cancelled && fn(), delay));

    // All landing spots use the FINAL box — where the element will sit
    // once the sizing agent has dragged it into shape.
    const bx = job.ox + job.final.x;
    const by = job.oy + job.final.y;
    const bw = job.final.w;
    const bh = job.final.h;
    const W = bounds.width;
    const H = bounds.height;
    const text = TYPED_KINDS.has(job.kind) ? (job.spec.text ?? '') : '';
    const typeMs = 42;

    // The geometry ramp: the sizing agent grabs the drawn box's corner and
    // DRAGS it to the canonical box, step by step, cursor riding the handle.
    const geomSteps = 11;
    const geomStepMs = 50;
    const runGeometryRamp = (node: HTMLDivElement) => {
      if (!surface) return;
      const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
      for (let step = 1; step <= geomSteps; step += 1) {
        const eased = 1 - Math.pow(1 - step / geomSteps, 2);
        later(step * geomStepMs, () =>
          patchRect(
            job.rectId,
            rectFields(
              lerp(job.drawn.x, job.final.x, eased),
              lerp(job.drawn.y, job.final.y, eased),
              lerp(job.drawn.w, job.final.w, eased),
              lerp(job.drawn.h, job.final.h, eased),
              surface,
            ),
          ),
        );
      }
      play(node, [{ transform: at(bx + bw, by + bh) }], {
        duration: geomSteps * geomStepMs,
        easing: 'ease-out',
      });
    };

    // One STOP on a cursor's tour: fly there, click, run the edit; `holdMs`
    // is how long the edit visibly takes after the click (typing, a ramp).
    interface CursorStop {
      target: { x: number; y: number };
      run: () => void;
      holdMs: number;
    }
    interface CursorScript {
      delay: number;
      enter: { x: number; y: number };
      stops: CursorStop[];
      exit: { x: number; y: number };
    }

    // The radius edit is a RAMP, not a toggle: the value climbs step by
    // step — a designer dragging the corner handle — while the cursor
    // itself pulls diagonally inward from the corner.
    const radiusEnd = radiusTarget(job.kind, job.final.w, job.final.h);
    const radiusSteps = 12;
    const radiusStepMs = 55;
    const runRadiusRamp = (
      node: HTMLDivElement,
      from: { x: number; y: number },
    ) => {
      for (let step = 1; step <= radiusSteps; step += 1) {
        const eased = 1 - Math.pow(1 - step / radiusSteps, 2);
        later(step * radiusStepMs, () =>
          patchBuild(job.rectId, (b) => ({
            ...b,
            radius: Math.round(radiusEnd * eased),
          })),
        );
      }
      const pull = Math.min(radiusEnd * 0.8, 26);
      play(
        node,
        [
          { transform: at(from.x, from.y) },
          { transform: at(from.x + pull, from.y + pull) },
        ],
        { duration: radiusSteps * radiusStepMs, easing: 'ease-out' },
      );
    };

    const setParts = (parts: number) =>
      patchBuild(job.rectId, (b) => ({
        ...b,
        parts: Math.max(b.parts, parts),
      }));
    const typeAll = () => {
      for (let n = 1; n <= text.length; n += 1) {
        later(n * typeMs, () =>
          patchBuild(job.rectId, (b) => ({ ...b, typed: n })),
        );
      }
    };

    // The content cursor's TOUR — each inner element is its own click.
    const typedStop = (fx: number, fy: number): CursorStop => ({
      target: { x: bx + bw * fx, y: by + bh * fy },
      run: () => {
        setParts(1);
        typeAll();
      },
      holdMs: text.length * typeMs + 200,
    });
    const contentStops: CursorStop[] =
      job.kind === 'card'
        ? job.spec.layout === 'stat'
          ? [
              // A stat card: the value is TYPED, label and delta placed.
              {
                target: { x: bx + bw * 0.16, y: by + bh * 0.32 },
                run: () => {
                  setParts(1);
                  typeAll();
                },
                holdMs: text.length * typeMs + 200,
              },
              {
                target: { x: bx + bw * 0.16, y: by + bh * 0.58 },
                run: () => setParts(2),
                holdMs: 140,
              },
              {
                target: { x: bx + bw * 0.16, y: by + bh * 0.76 },
                run: () => setParts(3),
                holdMs: 160,
              },
            ]
          : [
              // A media card: image block, typed title, description.
              {
                target: { x: bx + bw * 0.5, y: by + bh * 0.35 },
                run: () => setParts(1),
                holdMs: 160,
              },
              {
                target: { x: bx + bw * 0.14, y: by + bh * 0.78 },
                run: () => {
                  setParts(2);
                  typeAll();
                },
                holdMs: text.length * typeMs + 200,
              },
              {
                target: { x: bx + bw * 0.14, y: by + bh * 0.92 },
                run: () => setParts(3),
                holdMs: 160,
              },
            ]
        : job.kind === 'heading'
          ? [typedStop(0.06, 0.55)]
          : job.kind === 'input'
            ? [typedStop(0.1, 0.55)]
            : job.kind === 'button'
              ? [typedStop(0.5, 0.55)]
              : PART_COUNT[job.kind] > 0
                ? // icon-button, badge, avatar, image: one placing click.
                  [
                    {
                      target: { x: bx + bw * 0.5, y: by + bh * 0.5 },
                      run: () => setParts(1),
                      holdMs: 160,
                    },
                  ]
                : [];

    const cornerStop: CursorStop = {
      target: { x: bx + 3, y: by + 3 },
      run: () => {
        const node = cursorAt(1);
        if (node) runRadiusRamp(node, { x: bx + 3, y: by + 3 });
      },
      holdMs: radiusSteps * radiusStepMs + 180,
    };

    // The first cursor SIZES then fills: when the drawn box is off for the
    // element, it grabs the bottom-right handle and drags it into shape.
    const firstStops: CursorStop[] = [];
    if (needsResize && surface) {
      firstStops.push({
        target: {
          x: job.ox + job.drawn.x + job.drawn.w,
          y: job.oy + job.drawn.y + job.drawn.h,
        },
        run: () => {
          const node = cursorAt(0);
          if (node) runGeometryRamp(node);
        },
        holdMs: geomSteps * geomStepMs + 160,
      });
    }
    firstStops.push({
      target: { x: bx + bw * 0.38, y: by + bh * 0.6 },
      run: () => patchBuild(job.rectId, (b) => ({ ...b, fill: true })),
      holdMs: 120,
    });

    const scripts: CursorScript[] = [
      {
        delay: 200,
        enter: { x: W + 40, y: Math.max(by - 140, 20) },
        stops: firstStops,
        exit: { x: W + 60, y: Math.max(by - 180, -40) },
      },
    ];
    // Later cursors wait out the sizing drag, so they click a box that has
    // already reached its shape.
    const afterResize =
      needsResize && surface ? geomSteps * geomStepMs + 780 : 0;
    // No corner cursor where there is nothing to round (a heading is text).
    if (radiusEnd > 0) {
      scripts.push({
        delay: 620 + afterResize,
        enter: { x: clamp(bx + bw * 0.75, 60, W - 60), y: H + 40 },
        stops: [cornerStop],
        exit: { x: -60, y: Math.min(by + bh + 160, H + 40) },
      });
    }
    if (contentStops.length > 0) {
      scripts.push({
        delay: (radiusEnd > 0 ? 1120 : 620) + afterResize,
        enter: { x: W + 46, y: Math.min(by + bh + 180, H - 16) },
        stops: contentStops,
        exit: { x: W + 70, y: by + bh * 0.5 + 60 },
      });
    }

    // Sequencer: each cursor walks its stops, then leaves; the LAST edit of
    // the LAST cursor marks the build done (that is when the layer renames).
    let flying = scripts.length;
    let pendingEdits = scripts.reduce((sum, s) => sum + s.stops.length, 0);
    const editApplied = () => {
      pendingEdits -= 1;
      if (pendingEdits === 0)
        patchBuild(job.rectId, (b) => ({ ...b, done: true }));
    };
    scripts.forEach((script, index) => {
      const node = cursorAt(index);
      const press = pressAt(index);
      if (!node) return;
      node.style.opacity = '1';
      const visit = (
        stopIndex: number,
        from: { x: number; y: number },
        delay: number,
      ) => {
        const stop = script.stops[stopIndex];
        if (!stop) {
          // Single-keyframe: the flight starts from wherever the cursor
          // actually IS (e.g. pulled inward by the radius ramp).
          const flyOut = play(
            node,
            [{ transform: at(script.exit.x, script.exit.y), opacity: 0.85 }],
            { duration: 550, easing: 'cubic-bezier(0.5, 0, 0.8, 0.4)' },
          );
          flyOut.onfinish = () => {
            if (cancelled) return;
            flying -= 1;
            if (flying === 0) removeJob();
          };
          return;
        }
        const flight = play(
          node,
          stopIndex === 0
            ? [
                { transform: at(from.x, from.y) },
                { transform: at(stop.target.x, stop.target.y) },
              ]
            : // Later hops start from the cursor's current spot implicitly.
              [{ transform: at(stop.target.x, stop.target.y) }],
          {
            duration: stopIndex === 0 ? 700 : 430,
            delay,
            easing: 'cubic-bezier(0.3, 0.9, 0.25, 1)',
          },
        );
        flight.onfinish = () => {
          if (cancelled) return;
          if (press) {
            play(
              press,
              [
                { transform: 'scale(1)' },
                { transform: 'scale(0.78)' },
                { transform: 'scale(1)' },
              ],
              { duration: 240, easing: 'ease-out' },
            );
          }
          later(120, () => {
            stop.run();
            editApplied();
          });
          later(380 + stop.holdMs, () => visit(stopIndex + 1, stop.target, 0));
        };
      };
      visit(0, script.enter, script.delay);
    });

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      animations.forEach((animation) => animation.cancel());
    };
  };

  // Start every job exactly once, AFTER its cursor nodes have rendered.
  // Deliberately no per-render cleanup — several jobs run side by side and
  // a new drag must never interrupt a running build.
  useEffect(() => {
    for (const job of agentJobs) {
      if (startedJobsRef.current.has(job.rectId)) continue;
      startedJobsRef.current.add(job.rectId);
      jobCancelsRef.current.set(job.rectId, runAgentJob(job));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentJobs]);

  // Unmount-only teardown for whatever is still flying.
  useEffect(() => {
    const cancels = jobCancelsRef.current;
    return () => cancels.forEach((cancel) => cancel());
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // The real panels float OVER the canvas (inside the pointer-transparent
    // iframe), so the surface routes their region itself: a layer row click
    // selects that rect; anywhere else on a panel is chrome, not canvas.
    const panel = panelHit(event);
    if (panel) {
      if (panel.kind === 'layer-row') setSelectedId(panel.rectId);
      return;
    }
    const point = localPoint(event);
    const bounds = surfaceBounds();
    if (!point || !bounds) return;
    // jsdom has no pointer capture; browsers do, and it keeps the drag alive
    // outside the surface.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* unsupported environment */
    }

    const target = event.target as HTMLElement;
    const rectElement = target.closest?.(
      '[data-playground-rect]',
    ) as HTMLElement | null;

    if (rectElement) {
      const id = Number(rectElement.dataset.rectId);
      const hit = rects.find((entry) => entry.id === id);
      if (hit) {
        const px = {
          x: hit.x * bounds.width,
          y: hit.y * bounds.height,
          w: hit.w * bounds.width,
          h: hit.h * bounds.height,
        };
        const handle = target
          .closest?.('[data-handle]')
          ?.getAttribute('data-handle') as HandleId | null | undefined;
        if (handle) {
          // Resize about the opposite corner/edge.
          const anchorX = handle.includes('w') ? px.x + px.w : px.x;
          const anchorY = handle.includes('n') ? px.y + px.h : px.y;
          gestureRef.current = {
            kind: 'resize',
            pointerId: event.pointerId,
            rectId: id,
            axis: handleAxis(handle),
            cursor: RESIZE_CURSOR_BY_HANDLE[handle],
            anchorX,
            anchorY,
            startX: px.x,
            startY: px.y,
            startW: px.w,
            startH: px.h,
          };
        } else {
          gestureRef.current = {
            kind: 'move',
            pointerId: event.pointerId,
            rectId: id,
            grabDX: point.x - px.x,
            grabDY: point.y - px.y,
          };
        }
        setSelectedId(id);
        return;
      }
    }

    // Empty canvas: a DRAG draws another rect; a plain click only deselects.
    setSelectedId(null);
    gestureRef.current = {
      kind: 'create',
      pointerId: event.pointerId,
      startX: point.x,
      startY: point.y,
      lastX: point.x,
      lastY: point.y,
    };
    paintDraft(gestureRef.current);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    // The cursor rides the WINDOW's own pointermove (this event bubbles to
    // the boundary); only the gesture is the canvas's business.
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const point = localPoint(event);
    const bounds = surfaceBounds();
    if (!point || !bounds) return;

    if (gesture.kind === 'create') {
      gesture.lastX = point.x;
      gesture.lastY = point.y;
      paintDraft(gesture);
      return;
    }

    if (gesture.kind === 'move') {
      const moving = rects.find((entry) => entry.id === gesture.rectId);
      if (!moving) return;
      const w = moving.w * bounds.width;
      const h = moving.h * bounds.height;
      const x = clamp(point.x - gesture.grabDX, 0, bounds.width - w);
      const y = clamp(point.y - gesture.grabDY, 0, bounds.height - h);
      patchRect(gesture.rectId, {
        x: x / bounds.width,
        y: y / bounds.height,
        labelX: Math.round(x),
        labelY: Math.round(y),
      });
      return;
    }

    if (gesture.kind === 'resize') {
      const alongX = gesture.axis !== 'y';
      const alongY = gesture.axis !== 'x';
      const x = alongX ? Math.min(point.x, gesture.anchorX) : gesture.startX;
      const w = alongX
        ? Math.max(Math.abs(point.x - gesture.anchorX), MIN_RECT_SIZE)
        : gesture.startW;
      const y = alongY ? Math.min(point.y, gesture.anchorY) : gesture.startY;
      const h = alongY
        ? Math.max(Math.abs(point.y - gesture.anchorY), MIN_RECT_SIZE)
        : gesture.startH;
      patchRect(gesture.rectId, rectFields(x, y, w, h, bounds));
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (gesture.kind !== 'create') return;
    if (draftRef.current) draftRef.current.style.display = 'none';

    const bounds = surfaceBounds();
    if (!bounds) return;

    const x = Math.min(gesture.startX, gesture.lastX);
    const y = Math.min(gesture.startY, gesture.lastY);
    const w = Math.abs(gesture.lastX - gesture.startX);
    const h = Math.abs(gesture.lastY - gesture.startY);
    // ONLY a real drag draws — a plain click has done its job at
    // pointerdown (deselect) and never places a shape.
    if (w < DRAG_THRESHOLD && h < DRAG_THRESHOLD) return;
    const id = addRect(x, y, w, h, bounds);
    // …and the SWARM takes over: the cursors fly to the fresh shape and
    // build the element its proportions — and NEIGHBORS — suggest, one
    // property at a time. A strip above an existing button becomes that
    // composition's heading; a strip under media becomes its CTA.
    const box = { x, y, w, h };
    const kind = classifyElement(w, h, {
      above: neighborKind(rects, bounds, box, 'above'),
      below: neighborKind(rects, bounds, box, 'below'),
    });
    // Rotate through the kind's variant pool, so consecutive builds differ:
    // another label, a search bar instead of a prompt, a stat card.
    const pool = VARIANTS[kind];
    const variantIndex = variantCursorRef.current[kind] ?? 0;
    const spec = pool[variantIndex % pool.length]!;
    variantCursorRef.current[kind] = variantIndex + 1;
    patchRect(id, {
      build: {
        kind,
        spec,
        fill: false,
        radius: 0,
        parts: 0,
        typed: 0,
        done: false,
      },
    });
    const windowBox = boundsOf(boundaryRef.current);
    setAgentJobs((list) => [
      ...list,
      {
        rectId: id,
        kind,
        spec,
        ox: windowBox ? bounds.left - windowBox.left : 0,
        oy: windowBox ? bounds.top - windowBox.top : 0,
        drawn: box,
        final: canonicalBox(kind, box, bounds) ?? box,
      },
    ]);
  };

  const selectionChrome = (
    <>
      <span
        aria-hidden='true'
        className='pointer-events-none absolute -inset-px border'
        style={{ borderColor: SELECTION }}
      />
      {HANDLES.map((handle) => (
        <span
          aria-hidden='true'
          className={`absolute ${handle.className} size-2 rounded-[2px] border bg-white`}
          data-handle={handle.id}
          key={handle.id}
          style={{ borderColor: SELECTION }}
        />
      ))}
    </>
  );

  /** Plain blue size readout above the top-right corner, like the product. */
  const sizeBadge = (label: string, ref?: React.Ref<HTMLSpanElement>) => (
    <span
      aria-hidden='true'
      className='pointer-events-none absolute -top-5 right-0 text-[12px] leading-none font-semibold whitespace-nowrap'
      ref={ref}
      style={{ color: SELECTION }}
    >
      {label}
    </span>
  );

  const windowInsetStyle: CSSProperties = {
    left: WINDOW_INSET.left,
    top: WINDOW_INSET.top,
    right: WINDOW_INSET.right,
    bottom: WINDOW_INSET.bottom,
  };

  return (
    <>
      {/* The TOOL's boundary — the pictured window. Crossing it sprays the
        particles and hands the pointer to the tool's cursor for the WHOLE
        window (chrome included); the drawable canvas is a child, so
        chrome→canvas moves never re-fire enter/leave. */}
      <div
        aria-hidden='true'
        className='absolute z-[3] [cursor:none]'
        data-tool-playground=''
        onPointerEnter={handleToolEnter}
        onPointerLeave={handleToolLeave}
        onPointerMove={moveCursor}
        ref={boundaryRef}
        style={windowInsetStyle}
      >
        <div
          className='absolute touch-none overflow-hidden select-none'
          data-playground-canvas=''
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          ref={surfaceRef}
          style={{
            left: CANVAS_INSET_WITHIN_WINDOW.left,
            top: CANVAS_INSET_WITHIN_WINDOW.top,
            right: CANVAS_INSET_WITHIN_WINDOW.right,
            bottom: CANVAS_INSET_WITHIN_WINDOW.bottom,
            backgroundColor: CANVAS_BG,
            /* The snapshot's work surface rounds at 12px of its 1200px design
           width — the figure's measured `--embed-scale` (width ÷ 1200)
           carries that into screen px on every browser. */
            borderRadius: 'calc(var(--embed-scale, 1) * 12px)',
          }}
        >
          {/* The empty-canvas watermark, exactly as the product draws it — only
          while the canvas IS empty; the first rect replaces it as content. */}
          {rects.length === 0 ? (
            <div
              aria-hidden='true'
              className='pointer-events-none absolute inset-0 flex items-center justify-center'
              style={{
                color: WATERMARK_COLOR,
                filter:
                  'drop-shadow(-1px -1px 1.5px rgba(255,255,255,0.92)) drop-shadow(1.5px 2px 2.5px rgba(31,36,48,0.055))',
              }}
            >
              <CrystalMark className='h-auto w-[17%]' solid />
            </div>
          ) : null}
          {rects.map((entry) => (
            <div
              // The transitions ARE the agent's edits landing: the fill edit
              // recolors in place, the radius edit rounds in place.
              className='absolute transition-[background-color,border-radius,box-shadow] duration-300'
              data-playground-rect=''
              data-rect-id={entry.id}
              key={entry.id}
              style={{
                left: `${entry.x * 100}%`,
                top: `${entry.y * 100}%`,
                width: `${entry.w * 100}%`,
                height: `${entry.h * 100}%`,
                ...buildStyle(entry.build),
              }}
            >
              {entry.build ? (
                <div
                  className='absolute inset-0 overflow-hidden'
                  data-playground-element={entry.build.kind}
                  style={{ borderRadius: 'inherit' }}
                >
                  <BuildContent
                    build={entry.build}
                    h={entry.labelH}
                    w={entry.labelW}
                  />
                </div>
              ) : null}
              {entry.id === selectedId ? (
                <>
                  {selectionChrome}
                  {sizeBadge(`${entry.labelW} × ${entry.labelH}`)}
                </>
              ) : null}
            </div>
          ))}

          {/* The live rect while a new one is being drawn — driven
          imperatively so a drag never re-renders the tree per pointer move. */}
          <div
            className='absolute hidden'
            data-playground-draft=''
            ref={draftRef}
            style={{ backgroundColor: SHAPE_FILL }}
          >
            <span
              aria-hidden='true'
              className='pointer-events-none absolute -inset-px border'
              style={{ borderColor: SELECTION }}
            />
            {sizeBadge('', draftBadgeRef)}
          </div>
        </div>
      </div>

      {/* The tool cursor (iconoir cursor-pointer, solid) — its own topmost
        layer, so it never dips under the floating panels. Coordinates come
        from the WINDOW's box, which shares this layer's insets — the cursor
        covers the whole pictured editor, not just the canvas. */}
      <div
        aria-hidden='true'
        className='pointer-events-none absolute z-[5]'
        style={windowInsetStyle}
      >
        {/* The SWARMS' cursors — one crew per running job, under the user's
          own cursor, each animated imperatively (WAAPI) through its flight;
          the inner ref carries the click dip so the two transforms never
          fight over one element. */}
        {agentJobs.flatMap((job) =>
          [0, 1, 2].map((index) => {
            const slot = `${job.rectId}:${index}`;
            return (
              <div
                className='pointer-events-none absolute top-0 left-0 opacity-0 will-change-transform'
                data-playground-agent={slot}
                key={slot}
                ref={(el) => {
                  if (el) agentNodesRef.current.set(slot, el);
                  else agentNodesRef.current.delete(slot);
                }}
              >
                <div
                  ref={(el) => {
                    if (el) agentPressRef.current.set(slot, el);
                    else agentPressRef.current.delete(slot);
                  }}
                >
                  <AgentGlyph />
                </div>
              </div>
            );
          }),
        )}
        <div
          className='pointer-events-none absolute top-0 left-0 opacity-0'
          data-cursor-kind={cursorKind}
          data-playground-cursor=''
          ref={cursorRef}
        >
          {cursorKind === 'default' ? (
            // The tool arrow; tip on the pointer.
            <GradientGlyph
              hotspot={{ x: 5, y: 2 }}
              live={cursorLive}
              shape='arrow'
            />
          ) : cursorKind === 'move' ? (
            // Four-way move glyph, centred on the pointer.
            <GradientGlyph
              hotspot={{ x: 11, y: 11 }}
              live={cursorLive}
              shape='move'
            />
          ) : (
            // Double-ended resize arrow, turned to its handle's direction.
            <GradientGlyph
              hotspot={{ x: 11, y: 11 }}
              live={cursorLive}
              rotation={RESIZE_CURSOR_ROTATION[cursorKind]}
              shape='resize'
            />
          )}
        </div>
      </div>

      {/* Entry-burst particles sit UNDER the screenshot (negative z inside the
        figure's stacking context), so the spray peeks out from behind the
        tool's edge instead of drawing over the window. */}
      <div
        aria-hidden='true'
        className='pointer-events-none absolute -z-10'
        data-playground-particles=''
        style={windowInsetStyle}
      >
        {bursts.flatMap((burst) =>
          burst.particles.map((particle, index) => (
            <span
              className='absolute rounded-full'
              data-playground-particle=''
              key={`${burst.id}:${index}`}
              style={
                {
                  left: `${burst.x}px`,
                  top: `${burst.y}px`,
                  width: `${particle.size}px`,
                  height: `${particle.size}px`,
                  backgroundColor: particle.color,
                  '--particle-x': `${particle.dx}px`,
                  '--particle-y': `${particle.dy}px`,
                  animation: `playground-particle ${particle.durationMs}ms cubic-bezier(0.15, 0.65, 0.3, 1) ${particle.delayMs}ms both`,
                } as CSSProperties
              }
            />
          )),
        )}
      </div>
    </>
  );
}
