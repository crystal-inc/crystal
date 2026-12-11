/**
 * How the editor shows what the agent inserts, for scenes where it builds a
 * page edit by edit. The frame hugs its content, so each edit grows it to the
 * foot of what it added (frame-growth/FrameGrowthAnimation: FRAME_GROWTH_MS,
 * ease-out cubic, clipped from the top); what it added then fades in once the
 * growth is done (insert-reveal/InsertedContentReveal: opacity alone,
 * INSERTED_CONTENT_FADE_MS). The first edit inserts the frame itself, which
 * fades in with what it holds. FRAME_GROWTH_MS is restated here: its module
 * imports the renderer.
 *
 * A build is described by `feet`: the foot of each edit's band, as a fraction
 * of the finished frame's height, in the order the agent makes them.
 */
import { INSERTED_CONTENT_FADE_MS } from '@/features/agent/ui/insert-reveal/InsertedContentReveal';
import type { TimedKeyframe } from '../runtime/timeline';

const FRAME_GROWTH_MS = 300;
const EASE_OUT_CUBIC = 'cubic-bezier(0.33, 1, 0.68, 1)';
/** The editor waits up to 2 s between reveals; scenes run in time-lapse. */
const REVEAL_STEP_MS = 650;
/** How long the design takes to leave at the end of a loop. */
export const LEAVE_MS = 450;
const LEAVE_EASE = 'cubic-bezier(0.2, 0.7, 0.2, 1)';

const easeOutCubic = (p: number) => 1 - (1 - Math.max(0, Math.min(1, p))) ** 3;

/** One build in a scene's timeline: when its first edit lands, and when the
 * finished design leaves. */
export interface Build {
  designIn: number;
  leaving: number;
}

/** When edit `band` starts, from the first. */
const editAt = (designIn: number, band: number) =>
  designIn + band * REVEAL_STEP_MS;

/** When what edit `band` added starts to fade in. */
export const bandShownAt = (designIn: number, band: number) =>
  band === 0 ? designIn : editAt(designIn, band) + FRAME_GROWTH_MS;

/** From the first edit until the last band has appeared. */
export const buildMs = (feet: readonly number[]) =>
  bandShownAt(0, feet.length - 1) + INSERTED_CONTENT_FADE_MS;

/** The frame's height at `t`, as a fraction of the finished frame's. */
export function frameFraction(
  t: number,
  designIn: number,
  feet: readonly number[],
): number {
  let fraction = feet[0] ?? 1;
  for (let band = 1; band < feet.length; band++) {
    const start = editAt(designIn, band);
    if (t <= start) break;
    const from = feet[band - 1]!;
    fraction =
      from + (feet[band]! - from) * easeOutCubic((t - start) / FRAME_GROWTH_MS);
  }
  return fraction;
}

const inset = (foot: number) =>
  `inset(0 0 ${((1 - foot) * 100).toFixed(1)}% 0)`;

/** The frame's track over the whole scene: in with its first band, grown at
 * each edit, away with the design. */
export function frameKeyframes(
  builds: readonly Build[],
  feet: readonly number[],
  duration: number,
): TimedKeyframe[] {
  const first = inset(feet[0]!);
  const whole = inset(feet[feet.length - 1]!);
  return [
    { at: 0, opacity: 0, clipPath: first },
    ...builds.flatMap(({ designIn, leaving }) => [
      { at: designIn, opacity: 0, clipPath: first, easing: EASE_OUT_CUBIC },
      { at: designIn + INSERTED_CONTENT_FADE_MS, opacity: 1, clipPath: first },
      ...feet.slice(1).flatMap((foot, index) => {
        const start = editAt(designIn, index + 1);
        return [
          {
            at: start,
            opacity: 1,
            clipPath: inset(feet[index]!),
            easing: EASE_OUT_CUBIC,
          },
          { at: start + FRAME_GROWTH_MS, opacity: 1, clipPath: inset(foot) },
        ];
      }),
      { at: leaving, opacity: 1, clipPath: whole, easing: LEAVE_EASE },
      { at: leaving + LEAVE_MS, opacity: 0, clipPath: whole },
      { at: leaving + LEAVE_MS + 1, opacity: 0, clipPath: first },
    ]),
    { at: duration, opacity: 0, clipPath: first },
  ];
}

/** What edit `band` added (band 1 on; band 0 arrives with the frame): faded
 * in once the frame has grown to hold it, gone with the design. */
export function bandKeyframes(
  builds: readonly Build[],
  band: number,
  duration: number,
): TimedKeyframe[] {
  return [
    { at: 0, opacity: 0 },
    ...builds.flatMap(({ designIn, leaving }) => {
      const shown = bandShownAt(designIn, band);
      return [
        { at: shown, opacity: 0, easing: EASE_OUT_CUBIC },
        { at: shown + INSERTED_CONTENT_FADE_MS, opacity: 1 },
        { at: leaving + LEAVE_MS, opacity: 1 },
        { at: leaving + LEAVE_MS + 1, opacity: 0 },
      ];
    }),
    { at: duration, opacity: 0 },
  ];
}
