import { Tooltip } from '@repo/ui-kit/overlays';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  AlertCircle,
  Check,
  Globe,
  MessageCircle,
  RotateCw,
  Square,
} from '@repo/ui-kit/icons';
import { CrystalMark } from '@/shared/components/CrystalMark';
import './projectPreviewStatus.css';

export interface ProjectPreviewStatusProps {
  readonly name: string;
  readonly phase: 'idle' | 'starting' | 'waiting' | 'failed' | 'stopped';
  /** A short, user-facing description, never a shell command. */
  readonly step?: string | null;
  readonly error?: string | null;
  readonly recovery?: 'pending' | 'running' | 'unavailable' | 'failed';
  readonly onCancel?: () => void;
  readonly onRetry: () => void;
  readonly onOpenAgent?: () => void;
}

const PHASE_TITLES = {
  idle: 'Getting your preview ready',
  starting: 'Starting your project',
  waiting: 'Opening your preview',
  failed: 'Preview couldn’t start',
  stopped: 'Preview stopped',
} satisfies Record<ProjectPreviewStatusProps['phase'], string>;

const PHASE_DESCRIPTIONS = {
  idle: 'Setting up a local preview of your project.',
  starting: 'Running your project’s startup command.',
  waiting: 'Waiting for your project to accept connections.',
  failed: 'Your project needs a little attention before it can open.',
  stopped: 'You can start the preview again whenever you’re ready.',
} satisfies Record<ProjectPreviewStatusProps['phase'], string>;

const RECOVERY_DESCRIPTIONS = {
  pending: 'Waiting for the agent to check what went wrong.',
  running: 'The agent is checking what went wrong.',
  unavailable: 'Try again, or ask the agent for help.',
  failed: 'The agent couldn’t resolve the startup problem. You can try again.',
} satisfies Record<NonNullable<ProjectPreviewStatusProps['recovery']>, string>;

const STAGES = ['Start project', 'Open preview'] as const;

/** A view of startup state; the runtime and its lifetime belong to the caller. */
export function ProjectPreviewStatus({
  name,
  phase,
  step,
  error,
  recovery,
  onCancel,
  onRetry,
  onOpenAgent,
}: ProjectPreviewStatusProps) {
  const isTerminal = phase === 'failed' || phase === 'stopped';
  const activeStage = phase === 'waiting' ? 1 : 0;
  const StateIcon = phase === 'failed' ? AlertCircle : Square;

  return (
    <div className='project-preview-status' data-phase={phase}>
      <div className='project-preview-status__content'>
        <div className='project-preview-status__window' aria-hidden='true'>
          <div className='project-preview-status__window-bar'>
            <span className='project-preview-status__window-dots'>
              <i />
              <i />
              <i />
            </span>
            <span className='project-preview-status__window-address'>
              <Globe size={9} />
              <span />
            </span>
          </div>
          <div className='project-preview-status__window-body'>
            <span className='project-preview-status__connection' />
            <span className='project-preview-status__mark'>
              {isTerminal ? (
                <StateIcon size={27} />
              ) : (
                <CrystalMark
                  solid
                  className='project-preview-status__crystal'
                />
              )}
            </span>
            <span className='project-preview-status__connection' />
          </div>
        </div>

        <div className='project-preview-status__copy'>
          <Tooltip text={name}>
            <p className='project-preview-status__project'>{name}</p>
          </Tooltip>
          <div role='status' aria-live='polite' aria-atomic='true'>
            <h2 className='project-preview-status__title'>
              {PHASE_TITLES[phase]}
            </h2>
            <p className='project-preview-status__description'>
              {(!isTerminal && step) || PHASE_DESCRIPTIONS[phase]}
            </p>
            {phase === 'failed' && recovery && (
              <p className='project-preview-status__recovery'>
                <MessageCircle size={14} aria-hidden='true' />
                <span>{RECOVERY_DESCRIPTIONS[recovery]}</span>
              </p>
            )}
          </div>
        </div>

        {!isTerminal && (
          <ol
            className='project-preview-status__stages'
            aria-label='Preview startup stages'
          >
            {STAGES.map((label, index) => (
              <li
                key={label}
                aria-current={index === activeStage ? 'step' : undefined}
                data-state={
                  index < activeStage
                    ? 'complete'
                    : index === activeStage
                      ? 'active'
                      : 'next'
                }
              >
                <span
                  className='project-preview-status__stage-dot'
                  aria-hidden='true'
                >
                  {index < activeStage && <Check size={10} />}
                </span>
                <span>
                  {label}
                  {index < activeStage && (
                    <span className='sr-only'> complete</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}

        <div className='project-preview-status__actions'>
          {isTerminal ? (
            <>
              <Button
                onClick={onRetry}
                icon={<RotateCw size={14} aria-hidden='true' />}
              >
                Try again
              </Button>
              {phase === 'failed' && onOpenAgent && (
                <Button variant='ghost' onClick={onOpenAgent}>
                  Open agent
                </Button>
              )}
            </>
          ) : (
            <>
              <p className='project-preview-status__hint'>
                You can keep working while this starts.
              </p>
              {onCancel && (
                <Button variant='ghost' onClick={onCancel}>
                  Cancel
                </Button>
              )}
            </>
          )}
        </div>

        {phase === 'failed' && error && (
          <details className='project-preview-status__details'>
            <summary>Error details</summary>
            <pre>{error}</pre>
          </details>
        )}
      </div>
    </div>
  );
}
