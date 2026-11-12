import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { nodeSceneTargets } from '@repo/engine/scene';
import { Button } from '@repo/ui-kit/buttons/Button';
import { PANEL_SURFACE_STYLE } from '@repo/ui-kit/containers/panelSurface';
import { SelectPoint3d, X } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  FloatingFocusManager,
  OverlayPortal,
  useOverlay,
  Tooltip,
} from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { useMountEffect } from '@repo/shared/react';
import {
  useScenePageId,
  useSelectionActions,
} from '@/features/editor/core/hooks';
import {
  useActiveTokenSet,
  useOrderedSets,
  useSetStatuses,
  useTokenSetFilter,
  useTokenSets,
} from '@/features/editor/core/tokens';
import { useResolvedValue } from '@/features/editor/core/values/hooks/useResolvedValue';
import { ValueInputSwitch } from '../../shared/components/ValueInputSwitch';
import { countNoun } from '@/shared/utils/countNoun';
import { tokenTypeLabel } from '../../shared/domain/tokenTypeGroups';
import { useTokenDraft, useUsageCount } from '../../shared/hooks';
import { defaultCreateSetId } from '../domain/createDefaults';
import { tokenNameSuggestions } from '../domain/tokenNameSuggestions';
import { TokenTypeGrid } from './TokenTypeGrid';
import { DraftValidationContext } from '@repo/ui-kit/hooks';
import { TokenEditScope } from './TokenEditScope';
import type { TokenEditorFlush, TokenEditorTarget } from './useTokenEditor';

/** Editor width (px) — spec §4.5's ~272px anchored card. */
export const TOKEN_EDITOR_WIDTH = 272;
const FIELD_LABEL = 'text-property-label text-app-label-muted';
const INPUT =
  'h-7 w-full rounded-md bg-[var(--panel-input-bg)] px-2 text-label text-foreground outline-none';
/** Where the editor opens when its trigger had no rect to hang it on. */
const FALLBACK_ANCHOR = { x: 72, y: 72 };
/** Above the editor's own layer, so the Set menu is never drawn under it. */
const NESTED_MENU_Z_INDEX = 60;

interface TokenEditorPopoverProps {
  readonly target: TokenEditorTarget;
  readonly onClose: () => void;
  /**
   * Hands the controller this editor's flush, so replacing the editor (another
   * pill, "+ Token", close) settles a pending edit first.
   */
  readonly registerFlush?: (flush: TokenEditorFlush) => () => void;
}

/**
 * The one Token editor (spec §4.5), anchored beside whatever opened it. Create
 * commits on Enter / "Create"; Esc cancels. Edit previews live and commits on
 * close (✕ / Esc / Enter) — and when it is replaced or unmounted, through
 * `draft.flush`; a failed commit keeps it open, an unsavable draft stays open
 * on Enter and is discarded on ✕ / Esc. Remount per target (`key`).
 *
 * A nested control that consumes a key calls `preventDefault` (Enter) or
 * `stopPropagation` (Escape) so it never also submits or dismisses the editor.
 */
export function TokenEditorPopover({
  target,
  onClose,
  registerFlush,
}: TokenEditorPopoverProps) {
  const orderedSets = useOrderedSets();
  const statuses = useSetStatuses();
  const allSets = useTokenSets();
  const { lastUsedSetId } = useTokenSetFilter();
  const { selectSet } = useActiveTokenSet();
  const { setSelection } = useSelectionActions();
  const pageId = useScenePageId();

  const [pickedSetId, setPickedSetId] = useState<string | null>(null);
  const fallbackSetId = defaultCreateSetId({
    requestedSetId: target.mode === 'create' ? (target.setId ?? null) : null,
    filterSetId: null,
    lastUsedSetId,
    orderedSetIds: orderedSets.map((candidate) => candidate.id),
    statuses,
  });
  // Derived, not synced: a picked Set that was deleted falls back on read.
  const createSetId =
    pickedSetId !== null &&
    orderedSets.some((candidate) => candidate.id === pickedSetId)
      ? pickedSetId
      : fallbackSetId;

  // A create opened without a type asks for one before anything else.
  const [typeChosen, setTypeChosen] = useState(
    target.mode === 'edit' || target.type !== null,
  );

  const draft = useTokenDraft(
    target.mode === 'create' ? createSetId : null,
    target.mode === 'create'
      ? {
          editSetId: null,
          editTokenId: null,
          editPath: null,
          defaultType: target.type,
          namePrefix: target.prefix,
          defaultValue: target.value,
        }
      : {
          editSetId: target.setId,
          editTokenId: target.tokenId,
          editPath: target.path,
          defaultType: null,
        },
  );

  // `draft.flush` is stable (it reads the draft from refs), so registering it
  // once per mount is enough.
  useMountEffect(() => registerFlush?.(draft.flush));

  const usage = useUsageCount(target.mode === 'edit' ? target.path : '');
  const usageTotal = usage?.total ?? 0;
  const nodesOnPage =
    usage?.nodes.flatMap((location) =>
      location.node !== undefined && location.node.pageId === pageId
        ? [location.node.nodeId]
        : [],
    ) ?? [];
  const hasPageUsages = nodesOnPage.length > 0;
  const resolved = useResolvedValue(draft.value);

  const allPaths = useMemo(
    () =>
      [...allSets.values()].flatMap((set) =>
        [...set.tokens.values()].map((token) => token.path),
      ),
    [allSets],
  );
  const suggestions = tokenNameSuggestions(draft.name, allPaths);

  const listId = useId();
  const nameRef = useRef<HTMLInputElement>(null);

  /**
   * Edit mode's close. A failed commit always keeps the editor open, so its
   * error is seen and nothing typed is lost. A draft that cannot be saved
   * keeps it open on Enter (the inline error says why) and is discarded when
   * the editor is closed outright (✕ / Esc).
   */
  const commitAndClose = async (invalidDraft: 'keep-open' | 'discard') => {
    const result = await draft.save();
    if (result.error) return;
    if (result.invalid && invalidDraft === 'keep-open') return;
    onClose();
  };
  const create = async () => {
    // Validity is `save`'s call, not this render's: a value committed by the
    // same Enter that submits has not re-rendered yet.
    if (target.mode !== 'create' || !typeChosen) return;
    const result = await draft.save();
    if (result.setId) selectSet(result.setId);
    if (result.invalid || result.conflict || result.error) return;
    if (result.path !== undefined) {
      await target.onCreated?.({ name: result.path, type: draft.type });
    }
    onClose();
  };
  const dismiss = () => {
    // The registered controller owns settlement, including any in-flight save.
    if (registerFlush || target.mode === 'create') onClose();
    else void commitAndClose('discard');
  };

  const { nodeId, setFloating, floatingStyles, context, getFloatingProps } =
    useOverlay({
      open: true,
      onOpenChange: (open) => {
        if (!open) dismiss();
      },
      anchor: target.anchor ?? FALLBACK_ANCHOR,
      trigger: target.trigger,
      placement: 'right-start',
      role: 'dialog',
    });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.defaultPrevented)
      return;
    const element = event.target;
    // React bubbles through portals; Enter inside a nested popover (the colour
    // picker's fields) belongs to that popover, not to this form.
    if (!(element instanceof Node) || !event.currentTarget.contains(element))
      return;
    if (!(element instanceof HTMLInputElement) || element.type === 'checkbox')
      return;
    if (element.getAttribute('role') === 'combobox') return;
    event.preventDefault();
    if (target.mode === 'create') void create();
    else void commitAndClose('keep-open');
  };

  const setName =
    target.mode === 'edit' ? (allSets.get(target.setId)?.name ?? '') : '';

  const nameError = draft.isDuplicate
    ? 'A Token with this name already exists'
    : draft.validationField === 'name'
      ? draft.validationError
      : null;
  const valueError =
    draft.validationField === 'value' ? draft.validationError : null;

  return (
    <OverlayPortal nodeId={nodeId}>
      <FloatingFocusManager
        context={context}
        modal={false}
        initialFocus={nameRef}
        returnFocus={
          target.mode === 'create' && target.returnFocus !== null
            ? target.returnFocus
            : true
        }
      >
        <div
          ref={setFloating}
          style={{
            ...PANEL_SURFACE_STYLE,
            ...floatingStyles,
            zIndex: 50,
            width: TOKEN_EDITOR_WIDTH,
          }}
          {...getFloatingProps()}
          aria-label={target.mode === 'create' ? 'New Token' : 'Edit Token'}
          className='rounded-[12px]'
          onKeyDown={onKeyDown}
        >
          {/* The header names the TYPE; the Token's name lives once, in the
              Name field below. */}
          <div className='flex items-center gap-2 px-3 pt-2.5 pb-2'>
            <SelectPoint3d
              aria-hidden='true'
              size={14}
              strokeWidth={1.5}
              className='text-app-label-muted'
            />
            <span className='flex-1 truncate text-label font-medium text-foreground'>
              {typeChosen ? tokenTypeLabel(draft.type) : 'New Token'}
            </span>
            <button
              type='button'
              aria-label='Close token editor'
              onClick={dismiss}
              className='flex h-5 w-5 items-center justify-center rounded-md text-app-label-muted hover:bg-surface-hover'
            >
              <X aria-hidden='true' size={12} />
            </button>
          </div>

          <div className='flex flex-col gap-2 px-3 pb-3'>
            {draft.resolutionError ? (
              <InlineNotice appearance='surface' severity='error'>
                {draft.resolutionError}
              </InlineNotice>
            ) : null}
            {target.mode === 'create' &&
            target.type === null &&
            target.value === null ? (
              <TokenTypeGrid
                value={typeChosen ? draft.type : null}
                onChange={(type) => {
                  draft.setType(type);
                  setTypeChosen(true);
                }}
              />
            ) : null}

            <label className='flex flex-col gap-1'>
              <span className={FIELD_LABEL}>Name</span>
              <input
                ref={nameRef}
                list={listId}
                className={cn(INPUT, draft.isDuplicate && 'ring-1 ring-danger')}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={
                  nameError ? `${listId}-name-error` : undefined
                }
                value={draft.name}
                onChange={(event) => draft.setName(event.target.value)}
                placeholder='e.g. brand.primary'
              />
              <datalist id={listId}>
                {suggestions.map((suggestion) => (
                  <option key={suggestion} value={suggestion} />
                ))}
              </datalist>
            </label>
            {nameError ? (
              <InlineNotice
                appearance='plain'
                severity='error'
                live='off'
                id={`${listId}-name-error`}
              >
                {nameError}
              </InlineNotice>
            ) : null}

            {draft.showConsentRow ? (
              <label className='flex items-center gap-2 text-caption text-app-label-muted'>
                <input
                  type='checkbox'
                  checked={draft.updateConsumers}
                  onChange={(event) =>
                    draft.setUpdateConsumers(event.target.checked)
                  }
                />
                <span>{`Update ${draft.usageTotal} usages across the workspace`}</span>
              </label>
            ) : null}

            {typeChosen ? (
              <>
                <DraftValidationContext value={draft.setInputError}>
                  <ValueInputSwitch
                    type={draft.type}
                    value={draft.value}
                    onChange={draft.setValue}
                    editingPath={
                      target.mode === 'edit' ? target.path : undefined
                    }
                    aria-invalid={valueError ? true : undefined}
                    aria-describedby={
                      valueError ? `${listId}-value-error` : undefined
                    }
                    label='Value'
                    labelClassName={FIELD_LABEL}
                  />
                </DraftValidationContext>
                {resolved !== null ? (
                  <p
                    className={cn(
                      'text-caption',
                      resolved.error ? 'text-danger' : 'text-app-label-muted',
                    )}
                  >
                    →{' '}
                    <b className='font-medium text-foreground'>
                      {resolved.text}
                    </b>
                  </p>
                ) : null}
              </>
            ) : null}

            <label className='flex flex-col gap-1'>
              <span className={FIELD_LABEL}>Description</span>
              <input
                className={INPUT}
                value={draft.description}
                onChange={(event) => draft.setDescription(event.target.value)}
                placeholder='Optional'
              />
            </label>

            {target.mode === 'edit' ? (
              <TokenEditScope tokenId={target.tokenId} setId={target.setId} />
            ) : null}

            {target.mode === 'create' ? (
              orderedSets.length > 0 ? (
                <div className='flex flex-col gap-1'>
                  <span className={FIELD_LABEL}>Set</span>
                  <Select
                    value={createSetId ?? ''}
                    onChange={setPickedSetId}
                    options={orderedSets.map((candidate) => ({
                      value: candidate.id,
                      label: candidate.name,
                    }))}
                    menuZIndex={NESTED_MENU_Z_INDEX}
                    className='w-full'
                    aria-label='Set'
                  />
                </div>
              ) : (
                <p className='text-caption text-app-label-muted'>
                  Creates a new Global set
                </p>
              )
            ) : null}

            {valueError ? (
              <InlineNotice
                appearance='plain'
                severity='error'
                live='off'
                id={`${listId}-value-error`}
              >
                {valueError}
              </InlineNotice>
            ) : null}
            {draft.saveError ? (
              <InlineNotice appearance='plain' severity='error'>
                {draft.saveError}
              </InlineNotice>
            ) : null}
          </div>

          {target.mode === 'create' ? (
            <div className='flex items-center justify-end gap-2 border-t-[0.5px] border-[var(--panel-separator)] px-3 py-2'>
              <Button variant='ghost' onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant='primary'
                disabled={!typeChosen || !draft.canSave}
                onClick={() => void create()}
              >
                Create
              </Button>
            </div>
          ) : (
            <div className='flex items-center gap-1.5 border-t-[0.5px] border-[var(--panel-separator)] px-3 py-2 text-caption text-app-label-muted'>
              <span className='truncate'>{`${setName} · ${countNoun(usageTotal, 'usage')}`}</span>
              <span className='flex-1' />
              <Tooltip
                description={hasPageUsages ? '' : 'No usages on this page'}
              >
                <button
                  type='button'
                  aria-disabled={!hasPageUsages || undefined}
                  onClick={
                    hasPageUsages
                      ? () => setSelection(nodeSceneTargets(nodesOnPage))
                      : undefined
                  }
                  className='font-medium text-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-40'
                >
                  Select usages
                </button>
              </Tooltip>
            </div>
          )}
        </div>
      </FloatingFocusManager>
    </OverlayPortal>
  );
}
