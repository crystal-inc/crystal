import type { Variable } from '@repo/engine/variables';

export interface FilteredVariable {
  path: string;
  variable: Variable;
}
