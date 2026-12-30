import { Loader2, Layers } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import {
  codeLinkAvailable,
  useCodeLink,
  type CodeProjectTarget,
} from '../core/useCodeLink';

/** Opens source-derived, editable pages of the attached project. */
export function OpenInDesignButton({
  target,
  className,
}: {
  target: CodeProjectTarget;
  className: string;
}) {
  if (!codeLinkAvailable()) return null;
  return <Button target={target} className={className} />;
}

function Button({
  target,
  className,
}: {
  target: CodeProjectTarget;
  className: string;
}) {
  const link = useCodeLink(target);
  const running = link.phase === 'running';
  const label = running
    ? (link.step ?? 'Opening in design…')
    : link.phase === 'linked'
      ? 'Open in design again'
      : 'Open in design';
  return (
    <Tooltip label={label}>
      <button
        type='button'
        aria-label='Open in design'
        aria-busy={running}
        disabled={running}
        onClick={() => void link.open()}
        className={className}
      >
        {running ? (
          <Loader2
            size={15}
            className='animate-spin motion-reduce:animate-none'
          />
        ) : (
          <Layers size={15} />
        )}
      </button>
    </Tooltip>
  );
}
