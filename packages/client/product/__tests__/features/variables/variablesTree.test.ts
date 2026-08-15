import { describe, expect, it } from 'vitest';
import type { Variable, VariableId } from '@repo/engine/variables';
import { buildVariablesTree } from '@/features/variables/shared/components/variablesTree';

describe('buildVariablesTree', () => {
  it('keeps dotted Token grouping independent from slash-based Set grouping', () => {
    const id = 'token-button-label' as VariableId;
    const variable: Variable = {
      id,
      setId: 'product/buttons',
      path: 'button.label.primary',
      name: 'button.label.primary',
      type: 'string',
      value: { type: 'string', source: 'Continue' },
    };

    expect(buildVariablesTree([[id, 'button.label.primary', variable]])).toEqual([
      { kind: 'folder', path: 'button', label: 'button', level: 0 },
      { kind: 'folder', path: 'button.label', label: 'label', level: 1 },
      {
        kind: 'leaf',
        path: 'button.label.primary',
        variableId: id,
        variable,
        label: 'primary',
        level: 2,
        parentPath: 'button.label',
      },
    ]);
  });
});
