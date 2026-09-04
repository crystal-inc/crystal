import { Button } from '@repo/ui-kit/buttons/Button';

interface CollectionErrorProps {
  title: string;
  onRetry: () => void;
}

export function CollectionError({ title, onRetry }: CollectionErrorProps) {
  return (
    <div
      role='alert'
      className='flex flex-col items-start gap-3 rounded-[12px] bg-app-surface p-4 text-title text-foreground'
    >
      <p>{`Couldn't load ${title}.`}</p>
      <Button onClick={onRetry}>Try again</Button>
    </div>
  );
}
