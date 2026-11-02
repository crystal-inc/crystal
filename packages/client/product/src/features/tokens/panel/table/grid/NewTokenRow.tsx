import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useRef, useState, useId, type KeyboardEvent } from 'react';
import type { TokenType, TokenValue } from '@repo/engine/tokens';
import { useMountEffect } from '@repo/shared/react';
import { Select } from '@repo/ui-kit/inputs/Select';
import { useActiveTokenSet } from '@/features/editor/core/tokens';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { tokenTypeSummary } from '../../../shared/domain/tokenAuthoring';
import { TOKEN_TYPE_CATALOG } from '../../../shared/domain/tokenTypeGroups';
import { useTokenDraft } from '../../../shared/hooks';
import type { TokenEditorController } from '../../editor/useTokenEditor';
import { BODY_CELL, CELL_INPUT } from './cellStyles';
import { selectOwnsKey } from './selectOwnsKey';
import { editsValueInline, valueSource } from './TokenCellEditor';

interface NewTokenRowProps {
  readonly setId: string | null;
  /** `null` asks for a type first. Never a composite — those open the editor. */
  readonly type: TokenType | null;
  readonly editor: TokenEditorController;
  readonly onDone: (createdSetId: string | null) => void;
}

const DUPLICATE = 'A token with this name already exists in this set';

/**
 * "New token = new row" (spec §6): Name, Value and Description typed in place,
 * created in the Table's Set on Enter through the token editor's own create
 * path (so no Set means `Global`, as everywhere). Escape drops the row.
 */
export function NewTokenRow({ setId, type, editor, onDone }: NewTokenRowProps) {
  const draft = useTokenDraft(setId, {
    editSetId: null,
    editTokenId: null,
    editPath: null,
    defaultType: type,
  });
  const errorId = useId();
  const [typeChosen, setTypeChosen] = useState(type !== null);
  const [text, setText] = useState('');
  const rowRef = useRef<HTMLTableRowElement>(null);
  const { selectSet } = useActiveTokenSet();

  const pendingSave = useRef<Promise<boolean> | null>(null);
  useMountEffect(() =>
    editor.registerFlush(() => pendingSave.current ?? Promise.resolve(true)),
  );

  const create = async () => {
    if (!typeChosen || pendingSave.current) return;
    const saving = draft.save().then((result) => {
      if (result.invalid || result.error !== undefined || result.conflict)
        return false;
      onDone(result.setId ?? setId);
      return true;
    });
    pendingSave.current = saving;
    try {
      await saving;
    } finally {
      pendingSave.current = null;
    }
  };

  const chooseType = (next: TokenType) => {
    if (!editsValueInline({ type: next })) {
      // The editor creates into the Table's Set even when the List filter
      // points elsewhere; the Set also becomes the last-used one.
      if (setId !== null) selectSet(setId);
      void editor.openCreate({
        type: next,
        prefix: null,
        anchor: rowRef.current?.getBoundingClientRect() ?? null,
        setId,
        trigger: null,
      });
      onDone(null);
      return;
    }
    draft.setType(next);
    setTypeChosen(true);
    setText('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>) => {
    // The type / value Selects open and pick on Enter, and close their list
    // on Escape; the row must not claim those keys.
    if (event.defaultPrevented || selectOwnsKey(event.target, event.key))
      return;
    if (event.key === 'Enter') {
      event.preventDefault();
      void create();
    } else if (event.key === 'Escape') {
      if (pendingSave.current) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onDone(null);
    }
  };

  const summary = tokenTypeSummary(draft.type);
  const numeric = summary.authoring.kind === 'number-source';
  const nameError = draft.isDuplicate
    ? DUPLICATE
    : draft.validationField === 'name'
      ? draft.validationError
      : null;
  const valueError =
    typeChosen && draft.validationField === 'value'
      ? draft.validationError
      : null;
  const error = draft.isDuplicate
    ? DUPLICATE
    : (draft.saveError ??
      (typeChosen && draft.name.trim() !== '' ? draft.validationError : null));

  return (
    <tr ref={rowRef} onKeyDown={onKeyDown}>
      <td className={BODY_CELL}>
        <input
          aria-label='New token name'
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? errorId : undefined}
          autoFocus
          placeholder='Name'
          value={draft.name}
          onChange={(event) => draft.setName(event.target.value)}
          className={CELL_INPUT}
        />
        {error ? (
          <InlineNotice
            appearance='plain'
            severity='error'
            live={draft.saveError ? 'assertive' : 'off'}
            id={errorId}
          >
            {error}
          </InlineNotice>
        ) : null}
      </td>
      <td className={BODY_CELL}>
        {!typeChosen ? (
          <Select
            value=''
            placeholder='Type'
            aria-label='New token type'
            options={TOKEN_TYPE_CATALOG.map((entry) => ({
              value: entry.type,
              label: entry.label,
            }))}
            onChange={(next) => chooseType(next as TokenType)}
            className='w-full'
          />
        ) : summary.authoring.kind === 'select' ? (
          <Select
            value={valueSource(draft.value)}
            placeholder='Value'
            aria-label='New token value'
            aria-invalid={valueError ? true : undefined}
            aria-describedby={valueError ? errorId : undefined}
            options={summary.authoring.options.map((option) => ({
              value: option,
              label: option,
            }))}
            onChange={(next) =>
              draft.setValue({ ...draft.value, source: next } as TokenValue)
            }
            className='w-full'
          />
        ) : (
          <ValueSourceInput
            ariaLabel='New token value'
            aria-invalid={valueError ? true : undefined}
            aria-describedby={valueError ? errorId : undefined}
            text={text}
            onTextChange={(next) => {
              setText(next);
              draft.setValue({
                ...draft.value,
                source: numeric ? next.trim() : next,
              } as TokenValue);
            }}
            onCommit={() => undefined}
            tokenType={draft.type}
            placeholder='Value'
            className={numeric ? `${CELL_INPUT} font-mono` : CELL_INPUT}
            containerClassName='w-full min-w-0'
          />
        )}
      </td>
      <td className={BODY_CELL} />
      <td className={BODY_CELL}>
        <input
          aria-label='New token description'
          placeholder='Description'
          value={draft.description}
          onChange={(event) => draft.setDescription(event.target.value)}
          className={CELL_INPUT}
        />
      </td>
    </tr>
  );
}
