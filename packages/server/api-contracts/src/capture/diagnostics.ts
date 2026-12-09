import { z } from 'zod';

export const CaptureWarningSchema = z.object({
  code: z.enum([
    'UNSUPPORTED_NODE',
    'STYLE_UNSUPPORTED',
    'PAGE_TRUNCATED',
    'REQUEST_BLOCKED',
    'CAPTURE_LIMIT_EXCEEDED',
    'EXTRACTOR_PARTIAL',
  ]),
  severity: z.enum(['info', 'warning', 'error']),
  message: z.string(),
  path: z.array(z.string()).optional(),
});
export type CaptureWarning = z.infer<typeof CaptureWarningSchema>;

export const CaptureMetricsSchema = z.object({
  captureMs: z.number(),
  viewportWidth: z.number(),
  pixelRatio: z.number().optional(),
  pageHeight: z.number().optional(),
  nodeCount: z.number().optional(),
  requestCount: z.number().optional(),
  blockedRequestCount: z.number().optional(),
});
export type CaptureMetrics = z.infer<typeof CaptureMetricsSchema>;
