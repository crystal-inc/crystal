import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';

export function CreateWorkspaceError() {
  return (
    <InlineNotice
      appearance='surface'
      severity='error'
      className='mt-3 shrink-0'
    >
      Couldn&apos;t create file. Try again.
    </InlineNotice>
  );
}
