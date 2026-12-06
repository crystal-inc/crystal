import { holdsStaged } from './holdsStaged';
import type { ArrivalStagingRead } from './types';

/** Canvas node ids that still offer a visible hit or selection surface. */
export function withoutStaged(
  ids: ReadonlySet<string>,
  staging: ArrivalStagingRead | undefined,
): ReadonlySet<string> {
  if (!holdsStaged(staging)) return ids;
  const shown = [...ids].filter((id) => !staging.isStaged(id));
  return shown.length === ids.size ? ids : new Set(shown);
}
