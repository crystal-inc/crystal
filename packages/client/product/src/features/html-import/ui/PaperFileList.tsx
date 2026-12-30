import type { ReactNode } from 'react';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import { LoadingStatus } from '@/shared/components/LoadingStatus';
import { timeAgo } from '@/shared/timeAgo';

interface PaperFile {
  readonly id: string;
  readonly name: string;
  readonly folder: string | null;
  readonly updatedAt: string | null;
}

interface Props {
  files: readonly PaperFile[];
  /** Only files whose name or folder has it are shown, and chosen together. */
  query: string;
  loading: boolean;
  problem: string | null;
  onRetry(): void;
  disabled: boolean;
  chosen: ReadonlySet<string>;
  onChoose(chosen: ReadonlySet<string>): void;
}

const ROW_CLASS =
  'flex shrink-0 cursor-pointer items-center gap-2.5 rounded-[8px] px-2 py-1.5 transition-colors hover:bg-[var(--dashboard-hover)] has-focus-visible:ring-2 has-focus-visible:ring-foreground/30 has-focus-visible:ring-inset';
/** The row it stands in shows the focus. */
const BOX_CLASS = 'outline-none';

const ROW_HEIGHT = 49;
/** Three rows at least; past five, half of the next one says that there are more. */
const listHeight = (count: number) =>
  ROW_HEIGHT * (count > 5 ? 5.5 : Math.max(3, count));

/** The files of a Paper account, to choose one, several or all of. */
export function PaperFileList({
  files,
  query,
  loading,
  problem,
  onRetry,
  disabled,
  chosen,
  onChoose,
}: Props) {
  const wanted = query.trim().toLocaleLowerCase();
  const shown = files.filter(({ name, folder }) =>
    `${folder ?? ''} ${name}`.toLocaleLowerCase().includes(wanted),
  );
  const count = files.filter(({ id }) => chosen.has(id)).length;
  const shownChosen = shown.filter(({ id }) => chosen.has(id)).length;
  const all = shown.length > 0 && shownChosen === shown.length;

  const choose = (ids: readonly string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids)
      if (on) next.add(id);
      else next.delete(id);
    onChoose(next);
  };

  return (
    <fieldset disabled={disabled} className='-mx-2 flex min-w-0 flex-col'>
      <legend className='sr-only'>Paper files</legend>
      {shown.length > 0 ? (
        <label
          className={cn(
            ROW_CLASS,
            'text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]',
          )}
        >
          <input
            type='checkbox'
            className={BOX_CLASS}
            aria-label='Select all'
            ref={(box) => {
              if (box) box.indeterminate = shownChosen > 0 && !all;
            }}
            checked={all}
            onChange={() =>
              choose(
                shown.map(({ id }) => id),
                !all,
              )
            }
          />
          {count > 0 ? `${count} selected` : 'Select all'}
        </label>
      ) : null}
      <div
        className='flex flex-col gap-px overflow-y-auto overscroll-contain'
        // By all the files, not the ones shown, so the window does not jump while searching.
        style={{ height: listHeight(files.length) }}
      >
        {problem ? (
          <InlineNotice
            appearance='surface'
            severity='error'
            className='mx-2'
            action={{ label: 'Retry', onClick: onRetry }}
          >
            {problem}
          </InlineNotice>
        ) : loading ? (
          <Middle>
            <LoadingStatus label='Loading Paper files' />
          </Middle>
        ) : shown.length === 0 ? (
          <Middle>
            {files.length === 0
              ? 'No files in this Paper team yet.'
              : 'No files match your search.'}
          </Middle>
        ) : (
          shown.map(({ id, name, folder, updatedAt }) => (
            <label
              key={id}
              className={cn(
                ROW_CLASS,
                'text-[13px] leading-5 text-[var(--dashboard-text)] has-checked:bg-[var(--dashboard-control)]',
              )}
            >
              <input
                type='checkbox'
                className={BOX_CLASS}
                checked={chosen.has(id)}
                onChange={(event) => choose([id], event.target.checked)}
              />
              <span className='flex min-w-0 flex-col'>
                <span className='truncate'>{name}</span>
                <span className='truncate text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
                  {[folder, updatedAt && timeAgo(new Date(updatedAt))]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
            </label>
          ))
        )}
      </div>
    </fieldset>
  );
}

function Middle({ children }: { children: ReactNode }) {
  return (
    <div className='m-auto px-8 text-center text-[13px] leading-5 text-[var(--dashboard-text-tertiary)]'>
      {children}
    </div>
  );
}
