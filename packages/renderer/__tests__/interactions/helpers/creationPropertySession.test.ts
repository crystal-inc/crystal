import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FRAME_CREATION_PROPERTIES,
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
  it('owns nested Text and frame snapshots without structuredClone', () => {
    const textProperties: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      lineHeight: { unit: 'px', value: 24 },
    };
    const frameProperties = { width: 240.5, height: 160.25 };
    const resolveProperties = createCreationPropertiesResolver({
      text: () => textProperties,
      frame: () => frameProperties,
    });
    vi.stubGlobal('structuredClone', undefined);

    try {
      const textSession = captureCreationPropertySession(
        'text',
        resolveProperties,
        createNode,
      );
      const frameSession = captureCreationPropertySession(
        'frame',
        resolveProperties,
        createNode,
      );

      if (textProperties.lineHeight.unit !== 'auto') {
        textProperties.lineHeight.value = 48;
      }
      frameProperties.width = 320;

      expect(textSession.properties.lineHeight).toEqual({
        unit: 'px',
        value: 24,
      });
      expect(frameSession.properties).toEqual({ width: 241, height: 160 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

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

  it('lazily resolves sticky defaults and forwards null through rect creation', () => {
    const readTextProperties = vi.fn(() => DEFAULT_TEXT_CREATION_PROPERTIES);
    const resolveProperties = createCreationPropertiesResolver({
      text: readTextProperties,
    });

    expect(resolveProperties('rect')).toBeNull();
    expect(readTextProperties).not.toHaveBeenCalled();
    expect(resolveProperties('frame')).toBe(DEFAULT_FRAME_CREATION_PROPERTIES);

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

    expect(resolveProperties('text')).toBe(DEFAULT_TEXT_CREATION_PROPERTIES);
    expect(readTextProperties).toHaveBeenCalledOnce();
  });
});
