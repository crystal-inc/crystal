import { describe, expect, it } from 'vitest';
import {
  COMMON_TOKEN_TYPES,
  splitTypeGrid,
} from '@/features/tokens/panel/domain/editorTypes';
import { TOKEN_TYPE_CATALOG } from '@/features/tokens/shared/domain/tokenTypeGroups';

describe('splitTypeGrid', () => {
  it('puts the common types first, in their own order, and the rest in registry order', () => {
    const { common, more } = splitTypeGrid();
    expect(common.map((entry) => entry.type)).toEqual([...COMMON_TOKEN_TYPES]);
    expect(more.map((entry) => entry.type)).toEqual(
      TOKEN_TYPE_CATALOG.map((entry) => entry.type).filter(
        (type) => !COMMON_TOKEN_TYPES.includes(type),
      ),
    );
  });
});
