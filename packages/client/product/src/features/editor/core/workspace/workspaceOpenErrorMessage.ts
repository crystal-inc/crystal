import { WorkspaceSchemaVersionError } from '@repo/workspace';
import { describeLocalStorageFailure } from '@/shared/describeLocalStorageFailure';
import { messageForCode } from '@/shared/messageForCode';
import {
  WorkspaceAccessDeniedError,
  WorkspaceProtocolRetiredError,
  WorkspaceServerLoadError,
  WorkspaceUpdateRejectedError,
} from './hydrateFromAuthority';

const MESSAGES = {
  'access-denied': "You don't have access to this workspace.",
  'protocol-retired':
    'Update required: this version of Crystal can no longer sync with the server. Reload or update the app.',
  'server-load': 'Could not load this workspace from the server.',
} as const;

/** Known opening failures keep their next step; unexpected diagnostics stay in logs. */
export function workspaceOpenErrorMessage(error: unknown): string {
  if (
    error instanceof WorkspaceAccessDeniedError ||
    error instanceof WorkspaceProtocolRetiredError ||
    error instanceof WorkspaceServerLoadError
  ) {
    return messageForCode(
      MESSAGES,
      error.code,
      'Could not open this workspace. Please try again.',
    );
  }
  // Its message is written for the user and says what happens to the changes.
  if (error instanceof WorkspaceUpdateRejectedError) return error.message;
  if (error instanceof WorkspaceSchemaVersionError)
    return 'This workspace uses a different version of Crystal. Update the app and try again.';
  return (
    describeLocalStorageFailure(error) ??
    'Could not open this workspace. Please try again.'
  );
}
