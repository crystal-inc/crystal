import { describe, expect, it } from 'vitest';
import { hasComponent, readPlainText, type BaseNode } from '@repo/engine/nodes';
import {
  buildSlotNodes,
  type DraftSlotSpecV1,
} from '@/features/live-draft/draftSlots';

const PLACEMENT = { x: 40, y: -120, width: 960 } as const;

const slot = (
  sectionId: string,
  intent: string,
  complete = false,
): DraftSlotSpecV1 => ({ sectionId, intent, complete });

/** The slot frames, in the order `buildSlotNodes` emitted them. */
const framesOf = (nodes: readonly BaseNode[]) =>
  nodes.filter((node) => node.parentId === null);

/** The label a slot frame carries, read back as plain text. */
function labelOf(nodes: readonly BaseNode[], frame: BaseNode): string {
  const child = nodes.find(
    (node) => node.parentId === frame.id && hasComponent(node, 'text'),
  );
  if (child === undefined || !hasComponent(child, 'text')) {
    throw new Error(`slot ${frame.id} carries no text child`);
  }
  return readPlainText(child.components.text.doc);
}

describe('buildSlotNodes', () => {
  /**
   * The rule this module exists to honour (spec L4). A slot's height says nothing about the section
   * it stands for, because nothing has been generated for that section yet — so it must not vary
   * with the intent's length, nor with the section's position in the plan. Five intents spanning
   * one character to four hundred, in five different ordinals, must yield exactly one height.
   */
  it('gives every slot the same height regardless of its intent', () => {
    const nodes = buildSlotNodes(
      [
        slot('s1', 'a'),
        slot('s2', 'Hero with the headline offer'),
        slot('s3', 'x'.repeat(400)),
        slot('s4', ''),
        slot('s5', 'Three plan cards with a monthly/annual toggle'),
      ],
      PLACEMENT,
    );

    const heights = framesOf(nodes).map(
      (frame) => frame.components.transform.height,
    );

    expect(heights).toHaveLength(5);
    expect(new Set(heights).size).toBe(1);
  });

  it('stacks slots top to bottom without overlap', () => {
    const frames = framesOf(
      buildSlotNodes(
        [slot('s1', 'Hero'), slot('s2', 'Plans'), slot('s3', 'Footer')],
        PLACEMENT,
      ),
    );

    expect(frames).toHaveLength(3);
    expect(frames[0]!.components.transform.y).toBe(PLACEMENT.y);
    for (let index = 1; index < frames.length; index += 1) {
      const previous = frames[index - 1]!.components.transform;
      const current = frames[index]!.components.transform;
      expect(current.y).toBeGreaterThanOrEqual(previous.y + previous.height);
    }
  });

  it('spans the placement width', () => {
    const frames = framesOf(
      buildSlotNodes([slot('s1', 'Hero'), slot('s2', 'Plans')], PLACEMENT),
    );

    expect(frames).toHaveLength(2);
    for (const frame of frames) {
      expect(frame.components.transform.x).toBe(PLACEMENT.x);
      expect(frame.components.transform.width).toBe(PLACEMENT.width);
    }
  });

  it('carries the planned intent as the slot label', () => {
    const intents = ['Hero with the headline offer', 'Three plan cards'];
    const nodes = buildSlotNodes(
      intents.map((intent, index) => slot(`s${index}`, intent)),
      PLACEMENT,
    );

    expect(framesOf(nodes).map((frame) => labelOf(nodes, frame))).toEqual(
      intents,
    );
  });

  it('distinguishes a complete slot from a pending one', () => {
    const nodes = buildSlotNodes(
      [slot('s1', 'Hero', false), slot('s2', 'Hero', true)],
      PLACEMENT,
    );
    const frames = framesOf(nodes);
    expect(frames).toHaveLength(2);
    const [pending, complete] = frames;

    expect(pending!.components.appearance.opacity).not.toBe(
      complete!.components.appearance.opacity,
    );
    // The state shows in the slot's APPEARANCE, never in its shape — a completed section has no
    // more known geometry than a pending one until the candidate lands.
    expect(pending!.components.transform.height).toBe(
      complete!.components.transform.height,
    );
    expect(pending!.components.transform.width).toBe(
      complete!.components.transform.width,
    );
  });

  it('returns nothing for an empty plan', () => {
    expect(buildSlotNodes([], PLACEMENT)).toEqual([]);
  });
});
