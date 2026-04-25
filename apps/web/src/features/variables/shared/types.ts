import type { Variable } from '@repo/engine/variables';

export interface FilteredVariable {
  path: string;
  variable: Variable;
}

export interface FilteredVariableGroup {
  setId: string;
  setName: string;
  variables: FilteredVariable[];
}
