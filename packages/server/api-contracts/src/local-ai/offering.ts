import { z } from 'zod';

export const AiExecutionLocationSchema = z.enum(['device', 'crystal']);
export type AiExecutionLocation = z.infer<typeof AiExecutionLocationSchema>;
export const AiAvailabilityDiagnosticCodeSchema = z.enum([
  'agent.executable-missing',
  'agent.provider-not-authenticated',
  'agent.process-startup-failed',
  'agent.unsupported-version',
  'agent.device-required',
  'agent.device-disconnected',
  'agent.continuation-unavailable',
]);
export type AiAvailabilityDiagnosticCode = z.infer<
  typeof AiAvailabilityDiagnosticCodeSchema
>;
export const AiOfferingIdSchema = z.string().trim().min(1).max(128);
