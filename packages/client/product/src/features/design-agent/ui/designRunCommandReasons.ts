import type {
  DesignRunCommandAvailabilityV2,
  DesignRunCommandBindingReasonV2,
} from '../runtime/designRunSession';

/**
 * Why a design-run command cannot be issued right now, in words. The binding
 * reasons are protocol codes; they reach the user only through this table —
 * as a tooltip or a line under a disabled control — never verbatim.
 */
const REASONS: Readonly<Record<DesignRunCommandBindingReasonV2, string>> = {
  RUN_UNAVAILABLE: 'The design run is not available yet.',
  CHECKPOINT_BINDING_UNAVAILABLE: 'Wait for the design to finish updating.',
  CANDIDATE_BINDING_UNAVAILABLE: 'This design option is not ready yet.',
  EVALUATION_BINDING_UNAVAILABLE: 'Wait for the design review to finish.',
  APPROVAL_BINDING_UNAVAILABLE: 'This design is not ready to be accepted yet.',
  AUTHORITY_GRANT_UNAVAILABLE: 'The agent cannot be given more frames now.',
  CONFLICT_BINDING_UNAVAILABLE: 'This conflict cannot be resolved yet.',
  AUTHORITATIVE_COMMIT_UNAVAILABLE: 'The design is still being saved.',
  CRYSTAL_AUTHORING_UNAVAILABLE:
    'Only a run that edits the canvas directly can be given frames.',
  RUN_NOT_WRITING: 'The design run has finished and makes no more changes.',
  OWNERSHIP_LIMIT_REACHED:
    'The agent can own at most 256 frames. Select fewer frames to hand over.',
};

export function designRunCommandReason(
  reason: DesignRunCommandBindingReasonV2,
): string {
  return REASONS[reason];
}

/** The reason text for a disabled command, or `undefined` when it is enabled. */
export function designRunCommandUnavailableReason(
  availability: DesignRunCommandAvailabilityV2,
): string | undefined {
  return availability.enabled
    ? undefined
    : designRunCommandReason(availability.reason);
}
