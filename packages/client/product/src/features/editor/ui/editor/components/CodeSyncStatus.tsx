import { useState, type FormEvent, type ReactNode } from 'react';
import {
  CodeSyncMappingSchema,
  type CodeSyncDesign,
  type CodeSyncResult,
  type CodeSyncReason,
  type CodeSyncTarget,
} from '@repo/api-contracts';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { AlertCircle, Check } from '@repo/ui-kit/icons';
import { ContextMenu, Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { useCodeSyncDocument } from '@/features/editor/core/code-mode/CodeSyncContext';

const iconButton =
  'grid size-6 shrink-0 cursor-pointer place-items-center text-app-label-muted hover:bg-app-control-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2';
const inputClass =
  'w-full rounded-md border border-border bg-background px-2 py-1.5 text-label';
const reasonLabels: Record<CodeSyncReason, string> = {
  changed_design: 'Design changed',
  design_missing: 'Design object unavailable',
  changed_code: 'Code changed',
  missing_file: 'Tracked file missing',
  unavailable: 'Tracked file unavailable',
  differs: 'Confirmed difference',
  unverified: 'Needs verification',
};

export function CodeSyncWorking({
  name,
  openChat,
}: {
  name: string;
  openChat?: () => void;
}) {
  return (
    <Tooltip description='Agent is working'>
      {openChat ? (
        <button
          type='button'
          aria-label={`Working · ${name} · Open chat`}
          className='size-5 cursor-pointer'
          onClick={openChat}
        />
      ) : (
        <span aria-label={`Working · ${name}`} className='size-5' />
      )}
    </Tooltip>
  );
}

export function CodeSyncStatus({
  name,
  design,
  result,
  className,
  presentation = 'inline',
  openChat,
  selectionControl,
}: {
  name: string;
  design: CodeSyncDesign;
  result: CodeSyncResult;
  className?: string;
  presentation?: 'inline' | 'canvas';
  openChat?: () => void;
  selectionControl?: ReactNode;
}) {
  const sync = useCodeSyncDocument();
  const [editing, setEditing] = useState<CodeSyncTarget | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  if (!sync || !result.status) return null;
  const label = result.status === 'in_sync' ? 'In sync' : 'Out of sync';
  const difference = result.targets.find(
    (target) => target.verification === 'differs',
  );
  const description =
    result.status === 'in_sync'
      ? 'All implementations confirmed'
      : reasonLabels[
          result.reasonCode ?? (difference ? 'differs' : 'unverified')
        ];
  const Icon = result.status === 'in_sync' ? Check : AlertCircle;
  const apply = async (action: Parameters<typeof sync.mutate>[0]) => {
    setPending(true);
    setError('');
    try {
      await sync.mutate(action);
      setEditing(null);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'The mapping could not be updated.',
      );
    } finally {
      setPending(false);
    }
  };
  const targetActions = (target: CodeSyncTarget) => (
    <>
      <ContextMenu.Item
        disabled={pending}
        onSelect={() =>
          void apply({
            action: 'save_sync',
            design,
            target: {
              targetId: target.targetId,
              location: target.location,
              files: target.files,
              verification: 'matches',
            },
          })
        }
      >
        Mark in sync
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={pending}
        onSelect={() => {
          setError('');
          setEditing(target);
        }}
      >
        Edit mapping…
      </ContextMenu.Item>
      <ContextMenu.Item
        destructive
        disabled={pending}
        onSelect={() =>
          void apply({
            action: 'remove_sync',
            design,
            targetId: target.targetId,
          })
        }
      >
        Remove mapping
      </ContextMenu.Item>
    </>
  );
  return (
    <>
      <ContextMenu>
        <Tooltip description={description}>
          <div className='inline-flex shrink-0'>
            {selectionControl ? (
              <ContextMenu.Trigger className={className}>
                {selectionControl}
              </ContextMenu.Trigger>
            ) : (
              <ContextMenu.ButtonTrigger
                label={`${label} · ${name}`}
                className={cn(
                  presentation === 'inline' ? iconButton : 'cursor-pointer',
                  className,
                )}
              >
                {presentation === 'inline' ? (
                  <Icon aria-hidden='true' size={13} />
                ) : null}
              </ContextMenu.ButtonTrigger>
            )}
          </div>
        </Tooltip>
        <ContextMenu.Content>
          {openChat ? (
            <ContextMenu.Item onSelect={openChat}>
              Open agent chat
            </ContextMenu.Item>
          ) : null}
          {result.targets.length === 1
            ? targetActions(result.targets[0]!)
            : result.targets.map((target) => (
                <ContextMenu.Sub key={target.targetId}>
                  <ContextMenu.SubTrigger>
                    {target.targetId}
                  </ContextMenu.SubTrigger>
                  <ContextMenu.SubContent>
                    {targetActions(target)}
                  </ContextMenu.SubContent>
                </ContextMenu.Sub>
              ))}
        </ContextMenu.Content>
      </ContextMenu>
      {editing ? (
        <EditMapping
          key={editing.targetId}
          target={editing}
          error={error}
          pending={pending}
          onClose={() => setEditing(null)}
          onSave={(target) =>
            void apply({ action: 'save_sync', design, target })
          }
        />
      ) : error ? (
        <Dialog
          open
          ariaLabel='Code mapping'
          onClose={() => setError('')}
          className='w-80 p-4'
        >
          <p
            role='alert'
            className='mb-3 whitespace-normal text-label text-destructive'
          >
            {error}
          </p>
          <button
            type='button'
            className='rounded-md bg-app-control px-3 py-1.5 text-label'
            onClick={() => setError('')}
          >
            Close
          </button>
        </Dialog>
      ) : null}
    </>
  );
}

function EditMapping({
  target,
  error,
  pending,
  onClose,
  onSave,
}: {
  target: CodeSyncTarget;
  error: string;
  pending: boolean;
  onClose(): void;
  onSave(target: CodeSyncTarget): void;
}) {
  const [location, setLocation] = useState(target.location);
  const [files, setFiles] = useState(target.files.join('\n'));
  const [validation, setValidation] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = CodeSyncMappingSchema.safeParse({
      targetId: target.targetId,
      location,
      files: files
        .split('\n')
        .map((path) => path.trim())
        .filter(Boolean),
    });
    if (!result.success) {
      setValidation(
        result.error.issues[0]?.message ?? 'Check the mapping details.',
      );
      return;
    }
    setValidation('');
    onSave(result.data);
  };
  const message = validation || error;
  return (
    <Dialog
      open
      ariaLabel='Edit code mapping'
      onClose={pending ? () => undefined : onClose}
      className='w-96 p-4'
    >
      <form
        className='grid gap-3 whitespace-normal text-label'
        onSubmit={submit}
      >
        <h2 className='text-base font-medium'>Edit code mapping</h2>
        <label className='grid gap-1'>
          Implementation location
          <input
            className={inputClass}
            required
            maxLength={512}
            value={location}
            onChange={(event) => setLocation(event.target.value)}
          />
        </label>
        <label className='grid gap-1'>
          Project-relative files
          <textarea
            className={inputClass}
            required
            rows={4}
            value={files}
            placeholder='One path per line'
            onChange={(event) => setFiles(event.target.value)}
          />
        </label>
        {message ? (
          <p role='alert' className='text-destructive'>
            {message}
          </p>
        ) : null}
        <div className='flex justify-end gap-2'>
          <button
            type='button'
            className='rounded-md px-3 py-1.5 hover:bg-app-control-hover'
            disabled={pending}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type='submit'
            className='rounded-md bg-foreground px-3 py-1.5 text-primary-foreground disabled:opacity-50'
            disabled={pending}
          >
            Save mapping
          </button>
        </div>
      </form>
    </Dialog>
  );
}
