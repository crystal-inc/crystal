import { describe, expect, it } from 'vitest';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  snapshotCreationPropertiesForNode,
  snapshotCreationPropertiesForType,
  type TextCreationProperties,
} from '../../../src/nodes';

describe('snapshotCreationPropertiesForType', () => {
  it('uses field parsers to own nested Text values', () => {
    const lineHeight = { unit: 'px' as const, value: 24 };
    const letterSpacing = { unit: 'percent' as const, value: 5 };
    const source: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      lineHeight,
      letterSpacing,
    };

    const snapshot = snapshotCreationPropertiesForType('text', source);
    lineHeight.value = 48;
    letterSpacing.value = 10;

    expect(snapshot).not.toBe(source);
    expect(snapshot.lineHeight).toEqual({ unit: 'px', value: 24 });
    expect(snapshot.lineHeight).not.toBe(lineHeight);
    expect(snapshot.letterSpacing).toEqual({ unit: 'percent', value: 5 });
    expect(snapshot.letterSpacing).not.toBe(letterSpacing);
  });

  it('canonicalizes frame geometry through its field parsers', () => {
    const source = { width: 240.5, height: 160.25 };

    const snapshot = snapshotCreationPropertiesForType('frame', source);
    source.width = 320;

    expect(snapshot).toEqual({ width: 241, height: 160 });
  });

  it('preserves null for node types without property memory', () => {
    expect(snapshotCreationPropertiesForType('rect', null)).toBeNull();
  });
});

describe('snapshotCreationPropertiesForNode', () => {
  it('projects configured node snapshots without exposing node-type dispatch', () => {
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 240, height: 160, rotation: 0 },
    });

    expect(snapshotCreationPropertiesForNode(frame)).toEqual({
      type: 'frame',
      properties: { width: 240, height: 160 },
    });
    expect(
      snapshotCreationPropertiesForNode(
        createNode('text', {
          transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
        }),
      ),
    ).toBeNull();
  });
});
