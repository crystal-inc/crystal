import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';

interface CollectionErrorProps {
  title: string;
  onRetry: () => void;
}

export function CollectionError({ title, onRetry }: CollectionErrorProps) {
  return (
    <InlineNotice
      appearance='surface'
      severity='error'
      action={{ label: 'Try again', onClick: onRetry }}
    >
      {`Couldn't load ${title}.`}
    </InlineNotice>
  );
}
