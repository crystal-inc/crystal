import { createContext, use } from 'react';

export interface WorkSpaceValue {
  /** Whether the work space beside the canvas is showing. */
  open: boolean;
  toggle: () => void;
}

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

/**
 * Lets chrome anywhere in the editor open the work space the Layout owns —
 * notably the left panel's nav, which sits inside a DIFFERENT panel provider
 * and so cannot reach the space's panel context.
 */
export function useWorkSpace(): WorkSpaceValue {
  const value = use(WorkSpaceContext);
  if (!value) {
    throw new Error('useWorkSpace must be used within the editor layout');
  }
  return value;
}
