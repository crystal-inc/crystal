import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { DesignRunPreviewStateV2 } from './types';

export function DesignRunPreview({
  state,
  onPresented,
  onFailed,
  onRetry,
}: Readonly<{
  state?: DesignRunPreviewStateV2;
  onPresented?(sceneHash: string): void;
  onFailed?(sceneHash: string): void;
  onRetry?(): void;
}>) {
  const [expanded, setExpanded] = useState(false);
  if (
    !state ||
    state.status === 'UNAVAILABLE' ||
    state.status === 'LOADING' ||
    state.status === 'FAILED'
  )
    return (
      <div className='space-y-2 rounded-lg border border-app-line p-3'>
        <p
          role={state?.status === 'FAILED' ? 'alert' : 'status'}
          className='text-foreground-secondary'
        >
          {state?.status === 'FAILED'
            ? state.message
            : state?.status === 'LOADING'
              ? 'Rendering your design…'
              : 'The visual preview is not ready yet.'}
        </p>
        {state?.status === 'FAILED' && onRetry ? (
          <Button onClick={onRetry}>Retry preview</Button>
        ) : null}
      </div>
    );
  const image = (
    <img
      alt='Proposed design before approval'
      src={state.image.src}
      width={state.image.width}
      height={state.image.height}
      className='h-auto w-full rounded-lg border border-app-line'
      onLoad={() => onPresented?.(state.sceneArtifactHash)}
      onError={() => onFailed?.(state.sceneArtifactHash)}
    />
  );
  return (
    <div className='space-y-2'>
      {image}
      <Button onClick={() => setExpanded(true)}>Enlarge preview</Button>
      <Dialog
        open={expanded}
        onClose={() => setExpanded(false)}
        ariaLabel='Design preview'
        className='w-[min(960px,calc(100vw-48px))] space-y-3 p-4'
      >
        {image}
        <div className='flex justify-end'>
          <Button onClick={() => setExpanded(false)}>Close preview</Button>
        </div>
      </Dialog>
    </div>
  );
}
