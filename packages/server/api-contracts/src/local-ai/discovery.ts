import { z } from 'zod';
import {
  AiAvailabilityDiagnosticCodeSchema,
  AiExecutionLocationSchema,
  AiOfferingIdSchema,
} from './offering';
import { DeviceAgentAdapterIdSchema } from './providers/identity';

export const AgentModelSummarySchema = z
  .object({
    id: AiOfferingIdSchema,
    executionLocation: AiExecutionLocationSchema,
    availability: z.enum(['available', 'unavailable']),
    unavailableReason: AiAvailabilityDiagnosticCodeSchema.optional(),
    displayName: z.string().min(1),
    continuationFamily: z.string().min(1).optional(),
    deviceModel: z
      .object({
        adapterId: DeviceAgentAdapterIdSchema,
        runtimeModelId: z.string().min(1).max(128),
        capabilities: z
          .object({
            streaming: z.boolean(),
            tools: z.boolean(),
            structuredOutput: z.boolean(),
            vision: z.boolean(),
          })
          .strict(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type AgentModelSummary = z.infer<typeof AgentModelSummarySchema>;

export const AgentAvailabilityDiagnosticSchema = z
  .object({
    code: AiAvailabilityDiagnosticCodeSchema,
    offeringId: AiOfferingIdSchema.optional(),
    message: z.string().min(1),
  })
  .strict();

export const AgentModelDiscoverySchema = z
  .object({
    models: z.array(AgentModelSummarySchema).readonly(),
    diagnostics: z.array(AgentAvailabilityDiagnosticSchema).readonly(),
  })
  .strict();

export type AgentAvailabilityDiagnostic = z.infer<
  typeof AgentAvailabilityDiagnosticSchema
>;
export type AgentModelDiscovery = z.infer<typeof AgentModelDiscoverySchema>;
