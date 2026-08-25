import {
  buildTextDocFragment,
  createNode,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  type BaseNode,
} from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';

/**
 * One planned section, as the canvas needs to draw it.
 *
 * `intent` is the planner's own words for what the section is FOR. It is real data — the plan
 * returned it — which is the whole reason a slot is allowed to carry a label at all (spec L4).
 * `complete` says the pipeline has finished realising that section; it is a fact about the RUN,
 * not a measurement of the result.
 */
export interface DraftSlotSpecV1 {
  readonly sectionId: string;
  readonly intent: string;
  readonly complete: boolean;
}

/** Where the slot column sits in world space. Supplied by the caller; never derived from the plan. */
export interface DraftSlotPlacementV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

/**
 * THE RULE THIS MODULE EXISTS TO HONOUR.
 *
 * Every slot is exactly this tall — the same number for the hero, the footer, a one-word intent and
 * a four-hundred-character one. Height is deliberately NOT a function of intent length, section
 * role, or ordinal, because no content has been generated for any of these sections yet: a taller
 * slot would be a visual claim about how much a section will contain, and nothing in the system
 * knows that. Spec L4 — "no invented skeleton geometry. Slots are labelled, not shaped."
 *
 * The number itself is a chrome constant chosen so a label reads comfortably. It is not a
 * prediction, which is exactly why it may be uniform.
 */
const SLOT_HEIGHT = 160;

/** Vertical breathing room between slots. Uniform for the same reason the height is. */
const SLOT_GAP = 24;

/** Inset of the label inside its slot. */
const LABEL_INSET = 20;

const LABEL_FONT_SIZE = 16;

/**
 * The label's box is fixed and truncating rather than content-sized: an auto-growing label would
 * make a slot's geometry depend on its intent's length through the back door.
 *
 * These two are the MECHANISM behind the uniform-height rule, not decoration. `autoResize: 'fixed'`
 * is what keeps the renderer's text intrinsic sizing off this node, and a non-null `maxLines` is
 * what caps the visible line count — with the frame's default `clipContent: true`, an auto-height
 * label would turn intent length into visible content height even though `SLOT_HEIGHT` never moved.
 * `LABEL_MAX_LINES` is exported so the test can pin the cap without restating the number.
 */
const LABEL_HEIGHT = 44;
export const LABEL_MAX_LINES = 2;

/**
 * The label is named for what it IS, not for the section it names — a slot's frame already carries
 * the intent, and two identically-named nodes per slot read as a duplicate in any layers view.
 */
const LABEL_NODE_NAME = 'Section intent';

const SLOT_SURFACE = { r: 0.925, g: 0.933, b: 0.945, a: 1 } as const;
const SLOT_OUTLINE = { r: 0.78, g: 0.8, b: 0.83, a: 1 } as const;
const LABEL_COLOR = { r: 0.25, g: 0.27, b: 0.31, a: 1 } as const;

/**
 * The one axis that carries run state. A finished section's slot is drawn at full strength and a
 * pending one is faded; both keep identical geometry, so "done" never reads as "bigger".
 */
const PENDING_OPACITY = 0.55;
const COMPLETE_OPACITY = 1;

/** Shown when the planner gave a section no words at all — a name, never geometry. */
const UNLABELLED_SECTION_NAME = 'Planned section';

/**
 * Ghost ids are derived from the section id rather than generated, so the same planned section maps
 * to the same slot node across rebuilds of the projection (a section going from pending to complete
 * is the same slot, redrawn). The `draft-slot:` prefix cannot collide with `generateId()`'s
 * counter ids, so a ghost is never mistaken for a committed node.
 */
export function draftSlotNodeIds(sectionId: string): Readonly<{
  frameId: string;
  labelId: string;
}> {
  return Object.freeze({
    frameId: `draft-slot:${sectionId}`,
    labelId: `draft-slot-label:${sectionId}`,
  });
}

function labelDoc(intent: string) {
  // An empty run is not a legal ProseMirror text node, and an intent CAN be empty — a paragraph
  // with no runs is the shape `buildTextDocFragment` documents for that case.
  return buildTextDocFragment([
    intent.length === 0
      ? { runs: [] }
      : {
          runs: [
            {
              text: intent,
              marks: [
                {
                  type: 'fontFamily',
                  attrs: { value: DEFAULT_FONT_FAMILY, variableRef: null },
                },
                {
                  type: 'fontSize',
                  attrs: { value: LABEL_FONT_SIZE, variableRef: null },
                },
                {
                  type: 'fontWeight',
                  attrs: { value: DEFAULT_FONT_WEIGHT, variableRef: null },
                },
                {
                  type: 'color',
                  attrs: { value: LABEL_COLOR, variableRef: null },
                },
              ],
            },
          ],
        },
  ]);
}

/**
 * Build the canvas nodes for a plan's slots: one frame per planned section, each carrying a text
 * child holding that section's intent.
 *
 * Pure — no `LocalScene`, no `SceneGraph`, no React. The result is a flat, PARENTS-FIRST list
 * (frame, its label, next frame, …) with each slot frame's `parentId` left `null`; the caller
 * decides what these nodes are parented to when it projects them.
 *
 * Pure but NOT cheap, and not value-idempotent: every label allocates a `Y.Doc` (two, in fact — the
 * text type's own defaults build one that the `text` override then discards), and two calls with
 * equal arguments return equal-VALUED but non-identical fragments. Call it when the plan or a
 * section's state changes, never per frame.
 */
export function buildSlotNodes(
  slots: readonly DraftSlotSpecV1[],
  placement: DraftSlotPlacementV1,
): readonly BaseNode[] {
  return slots.flatMap((slot, index) => {
    const { frameId, labelId } = draftSlotNodeIds(slot.sectionId);
    const opacity = slot.complete ? COMPLETE_OPACITY : PENDING_OPACITY;
    const frame: BaseNode = {
      ...createNode('frame', {
        // `index` — not the preceding intents — is what moves a slot down the column, so the stack
        // stays uniform however the plan is worded.
        transform: {
          x: placement.x,
          y: placement.y + index * (SLOT_HEIGHT + SLOT_GAP),
          width: placement.width,
          height: SLOT_HEIGHT,
          rotation: 0,
        },
        appearance: { opacity },
        fills: {
          fills: [
            {
              paint: { type: 'solid', color: SLOT_SURFACE },
              opacity: 1,
              visible: true,
            },
          ],
        },
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: SLOT_OUTLINE },
              weight: uniformValue(1),
              opacity: 1,
              position: 'inside',
              visible: true,
            },
          ],
        },
      }),
      id: frameId,
      name: slot.intent.length === 0 ? UNLABELLED_SECTION_NAME : slot.intent,
    };

    const label: BaseNode = {
      ...createNode('text', {
        transform: {
          x: LABEL_INSET,
          y: LABEL_INSET,
          width: Math.max(placement.width - LABEL_INSET * 2, 0),
          height: LABEL_HEIGHT,
          rotation: 0,
        },
        text: {
          autoResize: 'fixed',
          verticalAlign: 'top',
          textTruncation: 'ending',
          maxLines: LABEL_MAX_LINES,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: labelDoc(slot.intent),
        },
      }),
      id: labelId,
      name: LABEL_NODE_NAME,
      parentId: frame.id,
    };

    return [frame, label];
  });
}
