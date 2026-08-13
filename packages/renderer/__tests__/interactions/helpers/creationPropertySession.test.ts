import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createNode,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { createCreationPropertiesResolver } from '../../../src/types';
import { captureCreationPropertySession } from '../../../src/interactions/helpers/creationPropertySession';

const TRANSFORM = {
  x: 0,
  y: 0,
  width: 100,
  height: 40,
  rotation: 0,
};

describe('captureCreationPropertySession', () => {
  it('samples Text properties once and keeps that correlated snapshot stable', () => {
    const sampledLineHeight = { unit: 'px' as const, value: 24 };
    const sampledProperties: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      lineHeight: sampledLineHeight,
      horizontalAlignment: 'right',
      verticalAlignment: 'bottom',
    };
    const readTextProperties = vi.fn(() => sampledProperties);
    const resolveProperties = createCreationPropertiesResolver({
      text: readTextProperties,
    });

    const session = captureCreationPropertySession(
      'text',
      resolveProperties,
      createNode,
    );
    sampledLineHeight.value = 48;
    const node = session.createNode({ transform: TRANSFORM });

    expect(readTextProperties).toHaveBeenCalledTimes(1);
    expect(session.type).toBe('text');
    if (session.type !== 'text') {
      throw new Error('Expected a Text creation-property session');
    }
    expect(session.properties).not.toBe(sampledProperties);
    expect(session.properties.lineHeight).toEqual({ unit: 'px', value: 24 });
    expect(node.type).toBe('text');
    expect(node.components.text?.verticalAlign).toBe('bottom');
  });

  it('captures and forwards null through the same generic path for rect', () => {
    const readTextProperties = vi.fn(() => DEFAULT_TEXT_CREATION_PROPERTIES);
    const resolveProperties = createCreationPropertiesResolver({
      text: readTextProperties,
    });

    const session = captureCreationPropertySession(
      'rect',
      resolveProperties,
      createNode,
    );
    const node = session.createNode({ transform: TRANSFORM });

    expect(readTextProperties).not.toHaveBeenCalled();
    expect(session.type).toBe('rect');
    if (session.type !== 'rect') {
      throw new Error('Expected a rect creation-property session');
    }
    expect(session.properties).toBeNull();
    expect(node.type).toBe('rect');
  });
});
