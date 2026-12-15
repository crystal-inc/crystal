import { z } from 'zod';
import type { BrowserExecution } from '../browser';
import {
  admitBrowserExecution,
  admitBrowserInput,
  type BrowserWireInput,
} from '../compatibility/browser/index';
export const BrowserCallSchema = z
  .object({
    workspaceId: z.string().min(1).max(512),
    operationId: z.string().min(1).max(512),
    // Passed on as received: the executor admits older shapes.
    input: z.custom<BrowserWireInput>(
      (value) => admitBrowserInput(value) !== null,
    ),
  })
  .strict();
export const BrowserExecutionWireSchema = z
  .custom<BrowserExecution>((value) => admitBrowserExecution(value) !== null)
  .transform((value) => admitBrowserExecution(value)!);
