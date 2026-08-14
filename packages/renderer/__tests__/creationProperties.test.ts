import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FRAME_CREATION_PROPERTIES,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import { createCreationPropertiesResolver } from '../src/types';

describe('createCreationPropertiesResolver', () => {
  it('resolves sticky properties lazily and non-sticky properties as null', () => {
    const getText = vi.fn(() => DEFAULT_TEXT_CREATION_PROPERTIES);
    const getCreationProperties = createCreationPropertiesResolver({
      text: getText,
    });

    expect(getCreationProperties('rect')).toBeNull();
    expect(getText).not.toHaveBeenCalled();
    expect(getCreationProperties('text')).toBe(DEFAULT_TEXT_CREATION_PROPERTIES);
    expect(getText).toHaveBeenCalledOnce();
  });

  it('derives the frame baseline from engine configuration without a source', () => {
    const getCreationProperties = createCreationPropertiesResolver();

    expect(getCreationProperties('frame')).toBe(
      DEFAULT_FRAME_CREATION_PROPERTIES,
    );
  });
});
