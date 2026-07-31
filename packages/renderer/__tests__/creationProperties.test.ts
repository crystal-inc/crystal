import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '@repo/engine/nodes';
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
});
