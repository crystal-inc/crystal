import { expect, it } from 'vitest';
import { workspaceOpenErrorMessage } from '@/features/editor/core/workspace/workspaceOpenErrorMessage';
import {
  WorkspaceAccessDeniedError,
  WorkspaceProtocolRetiredError,
  WorkspaceServerLoadError,
} from '@/features/editor/core/workspace/hydrateFromAuthority';

it('does not infer a server failure from arbitrary exception text', () => {
  expect(
    workspaceOpenErrorMessage(
      new Error('Could not load this workspace from the server.'),
    ),
  ).toBe('Could not open this workspace. Please try again.');
});

it.each([
  new WorkspaceAccessDeniedError(),
  new WorkspaceProtocolRetiredError(),
  new WorkspaceServerLoadError(),
])('uses domain copy even if its diagnostic message changes', (error) => {
  const expected = error.message;
  error.message = 'raw transport detail';
  expect(workspaceOpenErrorMessage(error)).toBe(expected);
});
