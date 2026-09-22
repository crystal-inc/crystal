import type { WorkspaceDoc } from '@repo/workspace';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { ChevronDown, CircleDashed, X } from '@repo/ui-kit/icons';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCanvasAutocomplete } from './useCanvasAutocomplete';
import type { CanvasAutocompleteStatus } from './controller';

const STATUS: Record<CanvasAutocompleteStatus, string> = {
  off: 'Off',
  idle: 'Ready for your next edit',
  debouncing: 'Finding a suggestion…',
  selecting: 'Finding a suggestion…',
  ready:
    'Suggestions ready. Tab applies next, Shift+Tab applies all, Escape dismisses.',
  accepting: 'Applying…',
  abstained: 'No suggestion for this edit',
  unavailable: 'Jev is not configured',
  timeout: 'Jev took too long. Try again.',
  error: 'Jev is unavailable. Try again.',
};

const CONTROL =
  'cursor-pointer rounded-full transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

function CanvasAutocompleteSession({ doc }: { doc: WorkspaceDoc }) {
  const { state, runtime, clip, contours } = useCanvasAutocomplete(doc);
  const suggestion = state.suggestion;
  const busy =
    state.status === 'selecting' ||
    state.status === 'debouncing' ||
    state.status === 'accepting';
  const status =
    state.decision?.kind === 'none' && state.decision.reason === 'rate-limited'
      ? 'Jev request limit reached'
      : STATUS[state.status];
  const showStatus =
    state.mode !== 'off' && !suggestion && state.status !== 'idle';
  const score =
    state.decision?.kind === 'selected'
      ? (state.decision.ranking?.find(
          (entry) => entry.candidateId === suggestion?.id,
        ) ??
        (state.decision.candidateId === suggestion?.id ? state.decision : null))
      : state.decision?.kind === 'composed'
        ? (state.decision.choices.find(
            (choice) =>
              suggestion?.id ===
              `compose_${choice.questionId}_${choice.optionId}`,
          ) ?? null)
        : null;
  const evaluation = score
    ? `${score.suitability === undefined ? '' : `Jev suitability: ${Math.round(score.suitability * 100)}% · `}Choice share: ${Math.round(score.probability * 100)}%. These are model scores, not a prediction of your acceptance.`
    : state.mode === 'local'
      ? 'Local preview'
      : 'Continuing the accepted pattern';
  if (!clip.width || !clip.height) return null;
  return (
    <div
      className='pointer-events-none absolute z-30 overflow-hidden'
      style={{
        left: clip.x,
        top: clip.y,
        width: clip.width,
        height: clip.height,
      }}
    >
      <svg
        aria-hidden='true'
        className='absolute inset-0 h-full w-full text-accent'
      >
        {contours.map((contour) => (
          <rect
            key={contour.id}
            width={contour.width}
            height={contour.height}
            rx={contour.radius}
            transform={contour.transform}
            vectorEffect='non-scaling-stroke'
            fill='currentColor'
            fillOpacity={0.035}
            stroke='currentColor'
            strokeWidth={1.25}
            strokeDasharray='4 3'
          />
        ))}
      </svg>
      <div
        data-canvas-autocomplete-controls
        className='pointer-events-auto absolute bottom-3 left-3 flex max-w-[calc(100%-24px)] flex-col items-start gap-2 text-xs text-foreground'
      >
        <span className='sr-only' role='status'>
          {status}
        </span>
        {suggestion && (
          <Glass>
            <div className='flex max-w-full flex-col'>
              <div className='flex max-w-full items-center gap-3 rounded-2xl py-2 pl-3 pr-2'>
                <span title={evaluation} className='shrink-0'>
                  <CircleDashed
                    size={16}
                    className='text-accent'
                    aria-hidden='true'
                  />
                </span>
                <div className='min-w-0 max-w-72'>
                  <p
                    className='truncate font-medium leading-5'
                    title={suggestion.label}
                  >
                    {state.suggestions.length > 1
                      ? `${state.suggestions.length} suggestions`
                      : suggestion.label}
                  </p>
                  {state.suggestions.length === 1 && suggestion.explanation && (
                    <p
                      className='truncate text-[11px] leading-4 text-foreground-muted'
                      title={suggestion.explanation}
                    >
                      {suggestion.explanation}
                    </p>
                  )}
                </div>
                <button
                  type='button'
                  className={`${CONTROL} flex h-7 shrink-0 items-center gap-2 px-2 text-foreground-secondary disabled:opacity-50`}
                  aria-label={`Apply: ${suggestion.label}`}
                  title='Apply suggestion (Tab on canvas)'
                  disabled={state.status === 'accepting'}
                  onClick={() => {
                    void runtime?.accept();
                  }}
                >
                  <span className='sr-only'>Apply</span>
                  <kbd className='rounded-md border border-border bg-surface px-1.5 py-0.5 font-sans text-[10px] leading-4'>
                    Tab
                  </kbd>
                </button>
                {state.suggestions.length > 1 && (
                  <button
                    type='button'
                    className={`${CONTROL} flex h-7 shrink-0 items-center gap-2 px-2 text-foreground-secondary`}
                    aria-label='Apply all suggestions'
                    title='Apply all shown suggestions (Shift+Tab on canvas)'
                    onClick={() => {
                      void runtime?.acceptAll();
                    }}
                  >
                    <span>All</span>
                    <kbd className='rounded-md border border-border bg-surface px-1.5 py-0.5 font-sans text-[10px] leading-4'>
                      ⇧ Tab
                    </kbd>
                  </button>
                )}
                <button
                  type='button'
                  className={`${CONTROL} flex size-7 shrink-0 items-center justify-center text-foreground-muted hover:text-foreground`}
                  aria-label='Dismiss suggestion'
                  title='Dismiss suggestion (Esc)'
                  onClick={() => runtime?.dismiss()}
                >
                  <X size={14} aria-hidden='true' />
                </button>
              </div>
              {state.suggestions.length > 1 && (
                <ol
                  aria-label='Suggestions'
                  className='max-h-56 space-y-1 overflow-y-auto border-t border-border px-3 py-2'
                >
                  {state.suggestions.map((candidate, index) => (
                    <li
                      key={candidate.id}
                      className='flex items-start gap-2 py-1'
                    >
                      <span
                        className={`min-w-4 pt-0.5 text-[10px] ${index === 0 ? 'text-accent' : 'text-foreground-muted'}`}
                      >
                        {index + 1}
                      </span>
                      <div className='min-w-0 max-w-80'>
                        <p
                          className={
                            index === 0
                              ? 'font-medium'
                              : 'text-foreground-secondary'
                          }
                        >
                          {candidate.label}
                        </p>
                        <p className='text-[11px] text-foreground-muted'>
                          {candidate.kind === 'insert'
                            ? candidate.explanation
                            : `${candidate.targets.map((node) => node.name).join(', ')}${candidate.explanation ? ` · ${candidate.explanation}` : ''}`}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </Glass>
        )}
        <Glass>
          <div className='flex max-w-full flex-wrap items-center gap-1 rounded-2xl p-1'>
            <label
              htmlFor='canvas-autocomplete-mode'
              className='pl-2 text-[11px] text-foreground-muted'
            >
              Autocomplete
            </label>
            <div className='relative shrink-0'>
              <select
                id='canvas-autocomplete-mode'
                aria-label='Canvas autocomplete'
                value={state.mode}
                title={
                  state.mode === 'jev'
                    ? 'Jev uses recent edits and page examples, including element names, text and properties.'
                    : 'Choose an autocomplete mode'
                }
                className={`${CONTROL} h-7 appearance-none bg-transparent pl-2 pr-6 text-[11px] text-foreground-secondary`}
                onChange={(event) => {
                  const mode = event.target.value;
                  if (mode === 'off' || mode === 'local' || mode === 'jev')
                    runtime?.setMode(mode);
                }}
              >
                <option value='off'>Off</option>
                <option value='local'>Local</option>
                <option value='jev'>Jev</option>
              </select>
              <ChevronDown
                size={12}
                aria-hidden='true'
                className='pointer-events-none absolute right-1.5 top-2 text-foreground-muted'
              />
            </div>
            {state.mode !== 'off' && !suggestion && (
              <>
                <span
                  aria-hidden='true'
                  className='mx-0.5 h-3 w-px bg-border'
                />
                <button
                  type='button'
                  className={`${CONTROL} h-7 px-2 text-[11px] text-foreground-secondary disabled:cursor-default disabled:opacity-50`}
                  disabled={busy}
                  onClick={() => runtime?.suggest()}
                >
                  Suggest
                </button>
              </>
            )}
            {showStatus && (
              <span className='min-w-0 px-2 py-1 text-[11px] text-foreground-muted'>
                {status}
              </span>
            )}
          </div>
        </Glass>
      </div>
    </div>
  );
}

export function CanvasAutocomplete() {
  const doc = useWorkspaceDoc();
  return (
    <CanvasAutocompleteSession
      key={`${doc.id}:${doc.ydoc.clientID}`}
      doc={doc}
    />
  );
}
