import type { OperationsAPI } from '@repo/ai/bridge';
import { createNodeOps } from './nodes';
import { createAutoLayoutOps } from './autoLayout';
import { createComponentOps } from './components';
import { createVariableOps } from './variables';
import { createDispatch } from './dispatch';

export function createOperationsAPI(): OperationsAPI {
  const base = {
    ...createNodeOps(),
    ...createAutoLayoutOps(),
    ...createComponentOps(),
    ...createVariableOps(),
  };
  return {
    ...base,
    dispatch: createDispatch(base),
  };
}
