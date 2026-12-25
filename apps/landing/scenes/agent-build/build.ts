/**
 * The agent builds Lumen's pricing page in the editor, no chat in view: the
 * page arrives in three edits (the frame and its nav, the hero, the plans) as
 * the editor shows what the agent inserts, each layer joining the Layers tree
 * as it lands, under the agent's working frame. It reviews the page; then the
 * Pro plan card is selected, and the inspector shows what it is: an
 * instance of the Plan card component, its Pro variant, in auto layout.
 *
 * Every state is a function of scene time.
 */
import { AGENT_CANVAS_SCAN_MS } from '@/features/agent/ui/agentCanvasMotion';
import { INSERTED_CONTENT_FADE_MS } from '@/features/agent/ui/insert-reveal/InsertedContentReveal';
import { mountAgentCanvas } from '../kit/chrome/agent-canvas';
import {
  LEAVE_MS,
  bandKeyframes,
  bandShownAt,
  buildMs,
  frameFraction,
  frameKeyframes,
} from '../kit/chrome/insert-reveal';
import { mountAgentWork } from '../kit/chrome/agent-work';
import type { SceneDefinition } from '../kit/runtime/clock';
import { between, keyframesAt, presence } from '../kit/runtime/timeline';

/** Each edit's foot, as a fraction of the page's height (agent-build.css). */
const BAND_FOOT = [0.14, 0.45, 1] as const;

/** The agent's first edit. */
const DESIGN_IN = 900;
const BUILT = DESIGN_IN + buildMs(BAND_FOOT) + 300;
/** The agent looks the page over once it is built. */
const REVIEW_AT = BUILT + 150;
/** Then the Pro card is selected, and the inspector shows it. */
const SELECT_AT = REVIEW_AT + AGENT_CANVAS_SCAN_MS.review + 350;
const LEAVING = SELECT_AT + 5200;
const AGENT_BUILD_DURATION = LEAVING + LEAVE_MS + 350;

const easeOut = (p: number) => 1 - (1 - Math.min(1, Math.max(0, p))) ** 3;

function required<T extends Element>(doc: Document, selector: string): T {
  const element = doc.querySelector<T>(selector);
  if (!element) throw new Error(`The agent build page has no ${selector}`);
  return element;
}

export function createAgentBuild(doc: Document): SceneDefinition {
  const duration = AGENT_BUILD_DURATION;
  const win = required<HTMLElement>(doc, '.window');
  const canvas = required<HTMLElement>(doc, '.canvas');
  const design = required<HTMLElement>(doc, '.design');
  const label = required<HTMLElement>(doc, '.design-label');
  const selection = required<HTMLElement>(doc, '.selection');
  const inspector = required<HTMLElement>(doc, '.inspector');
  const canvasCard = required<HTMLElement>(doc, '[data-canvas-card]');
  const agentWork = mountAgentWork(doc);
  // The tree after each edit (the editor's own, build.mjs), shown from the
  // moment that edit's layers appear, then the tree with the card selected.
  const trees = BAND_FOOT.map((_, edit) => ({
    tree: required<HTMLElement>(doc, `[data-tree="${edit}"]`),
    from: bandShownAt(DESIGN_IN, edit),
  }));
  const selected = required<HTMLElement>(doc, '[data-tree="selected"]');

  // The page as the agent builds it (kit/chrome/insert-reveal).
  const builds = [{ designIn: DESIGN_IN, leaving: LEAVING }];
  keyframesAt(
    required(doc, '.design-frame'),
    duration,
    frameKeyframes(builds, BAND_FOOT, duration),
  );
  doc.querySelectorAll<HTMLElement>('.design-part').forEach((part) => {
    const band = Number(part.style.getPropertyValue('--band'));
    if (band > 0)
      keyframesAt(part, duration, bandKeyframes(builds, band, duration));
  });

  // The agent's presence, over the frame as tall as it has grown.
  let frameHeight = 1;
  const agent = mountAgentCanvas(canvas, () => {
    const host = canvas.getBoundingClientRect();
    const box = design.getBoundingClientRect();
    return {
      x: box.left - host.left,
      y: box.top - host.top,
      width: box.width,
      height: box.height * frameHeight,
    };
  });
  const overlay = presence([
    agent.working(DESIGN_IN, BUILT),
    agent.scan('review', REVIEW_AT),
  ]);

  return {
    id: 'agent-build',
    duration,
    still: SELECT_AT + 1500,
    loop: true,
    labels: {
      start: 0,
      'design-in': DESIGN_IN,
      hero: bandShownAt(DESIGN_IN, 1),
      plans: bandShownAt(DESIGN_IN, 2),
      review: REVIEW_AT,
      selected: SELECT_AT,
      leaving: LEAVING,
    },
    render(t) {
      const inView = t < LEAVING + LEAVE_MS;
      const shown = between(t, DESIGN_IN, LEAVING + LEAVE_MS);
      label.style.opacity = String(
        shown
          ? Math.min(
              easeOut((t - DESIGN_IN) / INSERTED_CONTENT_FADE_MS),
              1 - easeOut((t - LEAVING) / LEAVE_MS),
            )
          : 0,
      );
      win.toggleAttribute('data-working', between(t, DESIGN_IN, BUILT));
      agentWork(between(t, DESIGN_IN, SELECT_AT));

      // The layers join the tree as each edit lands, as the editor lists them.
      const picked = between(t, SELECT_AT, LEAVING);
      const current = picked
        ? undefined
        : trees.findLast(({ from }) => inView && t >= from);
      for (const { tree } of trees) tree.hidden = tree !== current?.tree;
      selected.hidden = !picked;

      // The selection, and the inspector the editor shows for it where the
      // canvas's own card stood.
      canvasCard.hidden = picked;
      selection.toggleAttribute('data-shown', picked);
      const panel = picked
        ? easeOut((t - SELECT_AT) / INSERTED_CONTENT_FADE_MS)
        : 0;
      inspector.style.opacity = String(panel);
      inspector.style.visibility = panel > 0 ? '' : 'hidden';

      frameHeight =
        t < DESIGN_IN ? BAND_FOOT[0] : frameFraction(t, DESIGN_IN, BAND_FOOT);
      overlay.sync(t);
    },
  };
}
