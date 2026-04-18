import type { Variable } from '@repo/engine/variables';

export interface FilteredVariable {
  path: string;
  variable: Variable;
}

export interface FilteredVariableGroup {
  setName: string;
  variables: FilteredVariable[];
}
