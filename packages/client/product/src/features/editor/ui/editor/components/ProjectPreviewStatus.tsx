import { Tooltip } from '@repo/ui-kit/overlays';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  AlertCircle,
  Check,
  Comment,
  Globe,
  RotateCw,
  Square,
} from '@repo/ui-kit/icons';
import { CrystalMark } from '@/shared/components/CrystalMark';
import type { CodePreviewSnapshot } from '@/features/editor/core/code-projects/codeProjectPreviews';
import './projectPreviewStatus.css';

export interface ProjectPreviewStatusProps {
  readonly name: string;
  readonly phase: 'idle' | 'starting' | 'waiting' | 'failed' | 'stopped';
  /** A short, user-facing description, never a shell command. */
  readonly step?: string | null;
  readonly error?: string | null;
  readonly recovery?: CodePreviewSnapshot['recovery'];
  readonly onCancel?: () => void;
  readonly onRetry: () => void;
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
  unavailable: 'Try again, or ask the agent for help.',
  failed: 'The agent couldn’t resolve the startup problem. You can try again.',
};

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
}: ProjectPreviewStatusProps) {
  const agentWorking =
    phase === 'failed' && (recovery === 'pending' || recovery === 'running');
  const agentWaiting = phase === 'failed' && recovery === 'waiting';
  const isTerminal =
    !agentWorking && (phase === 'failed' || phase === 'stopped');
  const activeStage = phase === 'waiting' ? 1 : 0;
  const StateIcon = agentWaiting
    ? Comment
    : phase === 'failed'
      ? AlertCircle
      : Square;

  return (
    <div
      className='project-preview-status'
      data-phase={agentWorking ? 'starting' : agentWaiting ? 'idle' : phase}
    >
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
              {agentWaiting
                ? 'Continue setup in chat'
                : agentWorking
                  ? 'Getting your preview ready'
                  : PHASE_TITLES[phase]}
            </h2>
            <p className='project-preview-status__description'>
              {agentWaiting
                ? 'Your agent has shared the next step in the conversation.'
                : agentWorking
                  ? 'The agent is setting up your preview in chat.'
                  : (!isTerminal && step) || PHASE_DESCRIPTIONS[phase]}
            </p>
            {phase === 'failed' &&
              (recovery === 'failed' || recovery === 'unavailable') && (
                <p className='project-preview-status__recovery'>
                  {RECOVERY_DESCRIPTIONS[recovery]}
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

        {phase === 'failed' && !agentWorking && error && (
          <details className='project-preview-status__details'>
            <summary>Error details</summary>
            <pre>{error}</pre>
          </details>
        )}
      </div>
    </div>
  );
}
