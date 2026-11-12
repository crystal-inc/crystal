import { Tooltip } from '@repo/ui-kit/overlays';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  ANIMATION_PREVIEW_LABELS,
  createAnimationPreviewPlayer,
  type AnimationPreviewKind,
} from './animationPreview';
import {
  animationPreviewTargetKey,
  readAnimationPreviewTarget,
  subscribeAnimationPreviewTarget,
} from './animationPreviewTarget';

const PREVIEWS: readonly AnimationPreviewKind[] = [
  'read',
  'look',
  'review',
  'create',
  'edit',
  'resize',
  'delete',
  'loading',
];
const buttonClass =
  'rounded border border-border px-2 py-1 text-foreground hover:bg-black/10 disabled:cursor-not-allowed disabled:opacity-40';

export function AnimationsTab() {
  const targetKey = useSyncExternalStore(
    subscribeAnimationPreviewTarget,
    animationPreviewTargetKey,
  );
  const target = useMemo(
    () => (targetKey ? readAnimationPreviewTarget() : null),
    [targetKey],
  );
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const service = useOptionalAgentSessionService();
  const [player] = useState(() =>
    createAnimationPreviewPlayer(setStatus, service),
  );
  useMountEffect(() => () => player.dispose());
  const play = (kind: AnimationPreviewKind) => {
    const current = readAnimationPreviewTarget();
    if (!current) return;
    setError(null);
    try {
      player.play(kind, current);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Preview could not start.',
      );
    }
  };
  return (
    <div className='space-y-3 p-3'>
      <p className='text-foreground-muted'>
        Select a frame or an element inside it on the canvas.
      </p>
      <div className='min-w-0 rounded border border-border px-2 py-1.5'>
        <div className='text-foreground-muted'>Target frame</div>
        <Tooltip text={target?.name ?? ''}>
          <div className='truncate'>{target?.name || 'No frame selected'}</div>
        </Tooltip>
      </div>
      <div className='grid grid-cols-2 gap-2'>
        {PREVIEWS.map((kind) => (
          <button
            key={kind}
            type='button'
            className={buttonClass}
            disabled={!target}
            onClick={() => play(kind)}
          >
            {ANIMATION_PREVIEW_LABELS[kind]}
          </button>
        ))}
      </div>
      <div className='flex items-center justify-between gap-2'>
        <span role='status' className='min-w-0 truncate text-foreground-muted'>
          {status ?? 'Idle'}
        </span>
        <button
          type='button'
          className={buttonClass}
          disabled={!status}
          onClick={() => player.stop()}
        >
          Stop
        </button>
      </div>
      {error ? (
        <p role='alert' className='text-danger'>
          {error}
        </p>
      ) : null}
      <p className='text-foreground-muted'>
        Visual previews only. The document stays unchanged. Loading runs until
        Stop.
      </p>
    </div>
  );
}
