/**
 * The hero's editor window, scrolled to: on its way up the screen the copy
 * above it goes and it settles, to the size that shows it whole beside
 * Claude Code's terminal, and becomes the agent turn. It settles as it
 * comes, so the page never stops: where the screen is too low for it to
 * settle on the way, it holds just as long as settling takes, never longer.
 * How far it has settled is the scroll position's alone, the same up as
 * down, as a scroll-driven scene should be (linear.app, raycast.com and
 * apple.com move their heroes with the page, and pin only for as long as
 * something changes). Reaching it settled on the way down, the page is
 * caught there for a moment (`onSettled`, landing-motion.tsx), so a quick
 * scroll does not carry past it unseen. Settled, the section's intro and a
 * switch stand above the windows; the switch picks what drives the canvas,
 * and brings its window to the front: the editor with its chat (`chat`), or
 * the terminal over MCP (`mcp`). Clicking the window behind does the same.
 *
 * The page's CSS does the drawing from what this sets on the preview:
 * `--merge` (0 to 1), the settled offset and scale, `data-merge-head` once
 * the intro and switch are in, `data-merged` once the turn plays, and
 * `data-hero-mode` on the windows. Only on a wide screen;
 * elsewhere the hero is its own scene alone.
 */

/**
 * Of the screen's height, how much scrolls by while the window settles,
 * all of it on its way to where it would hold.
 */
const SETTLE_SCREENS = 0.75;
/**
 * Of the screen's height, how far the page has scrolled before the window
 * starts to settle: at the top of the page the hero is always as it stands,
 * even on a screen low enough to show the window centred from the start.
 */
const START_SCREENS = 0.12;
/**
 * Once this much has settled, the agent turn plays instead of the hero's
 * scene: on view, not while it still moves.
 */
const MERGED_AT = 0.9;
/**
 * Once this much has settled, the section's intro and switch come in: early,
 * so the windows are never seen settled without them.
 */
const HEAD_AT = 0.6;
/** The windows never grow past this. */
const MAX_SCALE = 1.06;
/**
 * Of the room below the intro, how much the two windows take: all of it on a
 * low screen, where they would otherwise be too small to follow, easing to
 * less on a tall one, so the settled view has air round it. By the room's
 * height in CSS px.
 */
const FILL_LOW = { room: 480, fill: 1 };
const FILL_TALL = { room: 800, fill: 0.82 };
/** Room kept clear beside the two windows, and above and below them, in CSS px. */
const MARGIN_X = 40;
const MARGIN_Y = 28;
/**
 * The least room above the intro and switch, and the room between them and
 * the windows, in CSS px. The two together stand centred below the header,
 * so the settled view reads as a section of its own.
 */
const HEAD_TOP = 32;
const HEAD_GAP = 56;

type Mode = 'chat' | 'mcp';

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (p: number) => p * p * (3 - 2 * p);

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`The hero has no ${selector}`);
  return element;
}

export function connectHeroMerge(
  root: HTMLElement,
  {
    onSettled,
  }: {
    /** Scrolled down to where the window has just settled. */
    onSettled?: () => void;
  } = {},
): (() => void) | undefined {
  const preview = root.querySelector<HTMLElement>('[data-hero-merge]');
  if (!preview) return;
  const windows = required<HTMLElement>(preview, '[data-hero-window]');
  const editor = required<HTMLElement>(windows, '[data-hero-pane="chat"]');
  const terminal = required<HTMLElement>(windows, '[data-hero-pane="mcp"]');
  const heroScene = required<HTMLElement>(
    editor,
    '.hero-editor-scene:not(.hero-agent-scene)',
  );
  const turnScenes = [
    required<HTMLElement>(editor, '.hero-agent-scene'),
    required<HTMLElement>(terminal, '.hero-terminal-scene'),
  ];
  const copy = root.querySelector<HTMLElement>('[data-hero-copy]');
  const head = required<HTMLElement>(preview, '[data-hero-head]');
  const buttons = Array.from(
    head.querySelectorAll<HTMLButtonElement>('[data-hero-mode-button]'),
  );
  const wide = window.matchMedia('(min-width: 900px)');

  let active = false;
  let settleFrom = 0;
  let settleLength = 1;
  let centredAt = 1;
  let lastScrolled = window.scrollY;
  // Whether reaching the settled window on the way down catches the page:
  // once a pass, again once scrolled back above where it starts to settle.
  let armed = true;
  let merged = false;
  let headIn = false;
  let mode: Mode = 'chat';
  let frame: number | null = null;

  const hold = (scene: HTMLElement, held: boolean) =>
    scene.toggleAttribute('data-scene-hold', held);

  const setMerged = (next: boolean) => {
    if (next === merged) return;
    merged = next;
    preview.toggleAttribute('data-merged', merged);
    hold(heroScene, merged);
    turnScenes.forEach((scene) => hold(scene, !merged));
  };

  const setHeadIn = (next: boolean) => {
    if (next === headIn) return;
    headIn = next;
    preview.toggleAttribute('data-merge-head', headIn);
    // Out of view, its switch is out of reach too: no tab stop, nothing read.
    head.inert = !headIn;
  };

  const setMode = (next: Mode) => {
    if (next === mode || !headIn) return;
    mode = next;
    windows.dataset.heroMode = mode;
    buttons.forEach((button) =>
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.heroModeButton === mode),
      ),
    );
    turnScenes.forEach((scene) => (scene.dataset.sceneSegment = mode));
  };

  const update = () => {
    frame = null;
    if (!active) return;
    const scrolled = window.scrollY;
    const merge = smooth(clamp01((scrolled - settleFrom) / settleLength));
    const settledAt = settleFrom + settleLength;
    if (scrolled < settleFrom) armed = true;
    else if (armed && lastScrolled < settledAt && scrolled >= settledAt) {
      armed = false;
      onSettled?.();
    }
    lastScrolled = scrolled;
    preview.style.setProperty('--merge', String(merge));
    // The copy goes on the way to the hold.
    if (copy)
      copy.style.opacity = String(1 - smooth(clamp01(scrolled / centredAt)));
    setHeadIn(merge >= HEAD_AT);
    setMerged(merge >= MERGED_AT);
  };
  const schedule = () => {
    if (frame === null) frame = window.requestAnimationFrame(update);
  };

  /** Where the window holds, and how it settles there, from the layout. */
  /** The hero as it stands on its own: on a narrow screen, and once let go. */
  const standDown = () => {
    active = false;
    preview.removeAttribute('data-merge-ready');
    for (const property of ['--merge', '--hero-pin-top', '--hero-runway'])
      preview.style.removeProperty(property);
    if (copy) copy.style.removeProperty('opacity');
    setHeadIn(false);
    setMerged(false);
  };

  const measure = () => {
    if (!wide.matches) return standDown();
    active = true;
    preview.setAttribute('data-merge-ready', '');

    const header =
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          '--header-height',
        ),
      ) || 0;
    const viewWidth = document.documentElement.clientWidth;
    const viewHeight = window.innerHeight;
    const width = editor.offsetWidth;
    const height = editor.offsetHeight;

    // Where the window's top stands when it is centred below the header, or
    // just under the header when it is taller than that: where it holds.
    const top = Math.max(header + 16, (viewHeight + header - height) / 2);
    let natural = 0;
    for (
      let box: HTMLElement | null = preview;
      box;
      box = box.offsetParent as HTMLElement | null
    )
      natural += box.offsetTop;
    centredAt = Math.max(natural - top, 1);
    settleLength = SETTLE_SCREENS * viewHeight;
    // Settled by the time it would hold, unless the page starts too close.
    settleFrom = Math.max(START_SCREENS * viewHeight, centredAt - settleLength);
    // Held from when it is centred until it has settled: no longer.
    preview.style.setProperty('--hero-pin-top', `${top}px`);
    preview.style.setProperty(
      '--hero-runway',
      `${Math.max(0, settleFrom + settleLength - centredAt)}px`,
    );

    // The room the windows may take: below the intro and switch at their
    // highest, above the screen's foot.
    const headHeight = head.offsetHeight;
    const areaHeight =
      viewHeight - (header + HEAD_TOP + headHeight + HEAD_GAP) - MARGIN_Y;

    // The two windows' bounds, unscaled, from the editor's top left.
    const left = Math.min(0, terminal.offsetLeft);
    const right = Math.max(width, terminal.offsetLeft + terminal.offsetWidth);
    const bottom = Math.max(height, terminal.offsetTop + terminal.offsetHeight);
    const fill =
      FILL_LOW.fill +
      (FILL_TALL.fill - FILL_LOW.fill) *
        clamp01(
          (areaHeight - FILL_LOW.room) / (FILL_TALL.room - FILL_LOW.room),
        );
    const scale = Math.min(
      MAX_SCALE,
      (fill * (viewWidth - 2 * MARGIN_X)) / (right - left),
      (fill * areaHeight) / bottom,
    );
    // The intro, then the windows scaled from the editor's top left: the
    // two as one block, centred below the header.
    const block = headHeight + HEAD_GAP + bottom * scale;
    const headTop =
      header + Math.max(HEAD_TOP, (viewHeight - header - block) / 2 - 8);
    preview.style.setProperty('--merge-head-top', `${headTop - top}px`);
    preview.style.setProperty('--merge-scale', String(scale));
    preview.style.setProperty(
      '--merge-x',
      `${viewWidth / 2 - (windows.offsetLeft + ((left + right) / 2) * scale)}px`,
    );
    preview.style.setProperty(
      '--merge-y',
      `${headTop + headHeight + HEAD_GAP - top}px`,
    );
    schedule();
  };

  const toChat = () => setMode('chat');
  const toMcp = () => setMode('mcp');
  const pick = (event: Event) => {
    const next = (event.currentTarget as HTMLElement).dataset.heroModeButton;
    if (next === 'chat' || next === 'mcp') setMode(next);
  };
  buttons.forEach((button) => button.addEventListener('click', pick));
  editor.addEventListener('click', toChat);
  terminal.addEventListener('click', toMcp);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', measure);
  wide.addEventListener('change', measure);
  const resize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  resize?.observe(preview);
  head.inert = true;
  measure();

  return () => {
    buttons.forEach((button) => button.removeEventListener('click', pick));
    editor.removeEventListener('click', toChat);
    terminal.removeEventListener('click', toMcp);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', measure);
    wide.removeEventListener('change', measure);
    resize?.disconnect();
    if (frame !== null) window.cancelAnimationFrame(frame);
    standDown();
  };
}
