import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  useRef,
  useId,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type {
  MaterializedToken,
  TokenType,
  TokenValue,
} from '@repo/engine/tokens';
import { Select } from '@repo/ui-kit/inputs/Select';
import { useMountEffect } from '@repo/shared/react';
import { tokenValueToSourceText } from '@/features/editor/core/values/resolve/format';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { countNoun } from '@/shared/utils/countNoun';
import { tokenTypeSummary } from '../../../shared/domain/tokenAuthoring';
import { parseColorSource } from '../../../shared/domain/colorSource';
import { useTokenDraft } from '../../../shared/hooks';
import type { CellDirection } from '../domain/tableNavigation';
import { CELL_INPUT } from './cellStyles';
import { selectOwnsKey } from './selectOwnsKey';
import { TokenEditScope } from '../../editor/TokenEditScope';
import type { TokenEditorController } from '../../editor/useTokenEditor';

export type EditableCellColumn = 'name' | 'value' | 'description';

/** A composite value is edited in the anchored token editor, not in a cell. */
export function editsValueInline(token: { readonly type: TokenType }): boolean {
  return tokenTypeSummary(token.type).authoring.kind !== 'fields';
}

/** The authored source string of a primitive value, or `''`. */
export function valueSource(value: TokenValue): string {
  return 'source' in value && typeof value.source === 'string'
    ? value.source
    : '';
}

export interface TokenCellEditorProps {
  readonly token: MaterializedToken;
  readonly setId: string;
  readonly column: EditableCellColumn;
  /** The field's accessible name, e.g. "Value of brand.primary". */
  readonly label: string;
  readonly onDone: (move: CellDirection | null) => void;
  readonly registerFlush?: TokenEditorController['registerFlush'];
}

const DUPLICATE = 'A token with this name already exists in this set';

/**
 * One spreadsheet cell being edited (spec §6), over the token editor's own
 * draft (`useTokenDraft`, edit mode): its validation, its live canvas preview,
 * its rename-with-usages. One draft per cell edit, so a rename committed here
 * hands the next cell a draft seeded at the NEW path.
 *
 * Enter commits (an invalid draft stays open and says why). Tab / Shift+Tab
 * commit and ask to move. Escape discards. Leaving the cell commits a valid
 * draft and drops an invalid one.
 */
export function TokenCellEditor({
  token,
  setId,
  column,
  label,
  onDone,
  registerFlush,
}: TokenCellEditorProps) {
  const draft = useTokenDraft(null, {
    editSetId: setId,
    editTokenId: token.id,
    editPath: token.path,
    defaultType: null,
  });
  const errorId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const settled = useRef(false);
  const busy = useRef(false);
  const pendingSave = useRef<Promise<boolean> | null>(null);
  const saveFailed = useRef(false);
  // Enter blurs a source field before it reaches this cell; the blur must not
  // decide for it.
  const enterPending = useRef(false);
  const [text, setText] = useState(() => tokenValueToSourceText(token.value));
  const summary = tokenTypeSummary(token.type);
  const selectField = column === 'value' && summary.authoring.kind === 'select';

  // The cell's one control — an input, or a Select's trigger button (which
  // takes no id, so it is found rather than addressed).
  const focusField = () =>
    wrapperRef.current?.querySelector<HTMLElement>('input, button')?.focus();

  useMountEffect(() => {
    focusField();
  });

  useMountEffect(() =>
    registerFlush?.(async () => {
      if (pendingSave.current) return pendingSave.current;
      if (saveFailed.current) {
        focusField();
        return false;
      }
      const saved = await draft.flush();
      saveFailed.current = !saved;
      return saved;
    }),
  );

  const commit = async (move: CellDirection | null) => {
    if (settled.current || busy.current) return;
    busy.current = true;
    saveFailed.current = false;
    const saving = draft.save().then((result) => {
      if (result.invalid || result.error !== undefined || result.conflict) {
        saveFailed.current = true;
        focusField();
        return false;
      }
      if (!settled.current) {
        settled.current = true;
        onDone(move);
      }
      return true;
    });
    pendingSave.current = saving;
    try {
      await saving;
    } finally {
      busy.current = false;
      pendingSave.current = null;
    }
  };

  const cancel = () => {
    // A save in flight decides the outcome; discarding under it would race.
    if (settled.current || busy.current) return;
    settled.current = true;
    draft.discard();
    onDone(null);
  };

  /** Keys the cell's own Select owns (see `selectOwnsKey`). */
  const selectHasKey = (target: EventTarget, key: string): boolean =>
    selectField && selectOwnsKey(target, key);

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && !selectHasKey(event.target, event.key))
      enterPending.current = true;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enter = enterPending.current;
    enterPending.current = false;
    if (event.defaultPrevented || selectHasKey(event.target, event.key)) return;
    if (event.key === 'Tab') {
      event.preventDefault();
      void commit(event.shiftKey ? 'backward' : 'forward');
    } else if (event.key === 'Enter' && enter) {
      event.preventDefault();
      void commit(null);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (enterPending.current) return;
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    // Focus moved into a portalled list this cell opened (a Select's options).
    if (next instanceof Element && next.closest('[role="listbox"]')) return;
    if (draft.canSave) void commit(null);
    else cancel();
  };

  const error =
    draft.resolutionError ??
    (draft.isDuplicate ? DUPLICATE : null) ??
    draft.validationError ??
    draft.saveError;
  const accessibility = {
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errorId : undefined,
  };
  let field: ReactNode;
  if (column === 'name') {
    field = (
      <input
        {...accessibility}
        aria-label={label}
        value={draft.name}
        onChange={(event) => draft.setName(event.target.value)}
        className={CELL_INPUT}
      />
    );
  } else if (column === 'description') {
    field = (
      <input
        {...accessibility}
        aria-label={label}
        value={draft.description}
        placeholder='Add a description'
        onChange={(event) => draft.setDescription(event.target.value)}
        className={CELL_INPUT}
      />
    );
  } else if (summary.authoring.kind === 'select') {
    field = (
      <Select
        {...accessibility}
        value={valueSource(draft.value)}
        options={summary.authoring.options.map((option) => ({
          value: option,
          label: option,
        }))}
        onChange={(next) => {
          draft.setValue({ ...draft.value, source: next } as TokenValue);
          void commit(null);
        }}
        aria-label={label}
        className='w-full'
      />
    );
  } else {
    const numeric = summary.authoring.kind === 'number-source';
    field = (
      <ValueSourceInput
        {...accessibility}
        ariaLabel={label}
        text={text}
        onTextChange={(next) => {
          setText(next);
          const color =
            token.value.type === 'color'
              ? parseColorSource(next, token.value.source)
              : null;
          draft.setValue({
            ...draft.value,
            source: color?.ok ? color.value : numeric ? next.trim() : next,
          } as TokenValue);
        }}
        onCommit={() => undefined}
        onCancel={cancel}
        tokenType={token.type}
        excludePath={token.path}
        className={numeric ? `${CELL_INPUT} font-mono` : CELL_INPUT}
        containerClassName='w-full min-w-0'
      />
    );
  }

  return (
    <div
      ref={wrapperRef}
      className='flex min-w-0 flex-col gap-0.5 py-0.5'
      onKeyDownCapture={onKeyDownCapture}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      {field}
      {column === 'value' ? (
        <TokenEditScope tokenId={token.id} setId={setId} compact />
      ) : null}
      {column === 'name' && draft.showConsentRow ? (
        <span className='text-caption text-app-label-muted'>
          Updates {countNoun(draft.usageTotal, 'usage')}
        </span>
      ) : null}
      {error ? (
        <InlineNotice
          appearance='plain'
          severity='error'
          live={draft.saveError || draft.resolutionError ? 'assertive' : 'off'}
          id={errorId}
        >
          {error}
        </InlineNotice>
      ) : null}
    </div>
  );
}
