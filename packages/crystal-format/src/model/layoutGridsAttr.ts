import { completeLayoutGrids } from '@repo/engine/layout';
import type { AttrSpec } from './attrs';
import type { CrystalAttrValue } from './types';

/**
 * The `grids` attribute: a frame's layout grids. A field a grid leaves out takes its
 * default, so the scene only ever stores complete grids. Released files hold incomplete
 * ones, so an unreadable field is completed too rather than refusing the file.
 */
export const layoutGridsSpec: AttrSpec<'layoutGrids'> = {
  attr: 'grids',
  component: 'layoutGrids',
  read: (components) =>
    components.layoutGrids?.grids as unknown as CrystalAttrValue | undefined,
  write(value, draft) {
    if (
      !Array.isArray(value) ||
      !value.every((v) => v && typeof v === 'object' && !Array.isArray(v))
    )
      return `grids: unexpected value ${JSON.stringify(value)}`;
    draft.layoutGrids = {
      grids: completeLayoutGrids(value, { visibleWhenUnset: true }),
    };
    return undefined;
  },
};
