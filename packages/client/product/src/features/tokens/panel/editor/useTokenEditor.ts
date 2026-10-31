import { useCallback, useRef, useState, type RefObject } from 'react';
import type { TokenId, TokenType, TokenValue } from '@repo/engine/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

export type TokenEditorTarget =
  | {
      readonly mode: 'create';
      readonly trigger?: HTMLElement | null;
      readonly key: number;
      readonly anchor: DOMRect | null;
      readonly type: TokenType | null;
      readonly prefix: string | null;
      /** What the new Token opens holding — a field's value for "Create token from value". */
      readonly value: TokenValue | null;
      /** Told the new Token's path once it exists (e.g. to bind it to the field). */
      readonly onCreated:
        | ((token: {
            readonly name: string;
            readonly type: TokenType;
          }) => void | Promise<unknown>)
        | null;
      /** Where focus goes when the editor closes; null = where it came from. */
      readonly returnFocus: RefObject<HTMLElement | null> | null;
      /**
       * The Set the caller creates into (the Table's shown Set); outranks the
       * List filter and the last-used Set. Absent: the usual default applies.
       */
      readonly setId?: string | null;
    }
  | {
      readonly mode: 'edit';
      readonly trigger?: HTMLElement | null;
      readonly key: number;
      readonly anchor: DOMRect | null;
      readonly setId: string;
      readonly tokenId: TokenId;
      readonly path: string;
    };

/**
 * Settles whatever the open editor still holds before it is replaced. Resolves
 * `false` when that editor must stay open (its commit failed, and it now shows
 * why); `true` when it may go.
 */
export type TokenEditorFlush = () => Promise<boolean>;

export interface TokenEditorController {
  readonly target: TokenEditorTarget | null;
  readonly openCreate: (input: {
    trigger?: HTMLElement | null;
    type: TokenType | null;
    prefix: string | null;
    anchor: DOMRect | null;
    value?: TokenValue;
    onCreated?: (token: {
      readonly name: string;
      readonly type: TokenType;
    }) => void;
    returnFocus?: RefObject<HTMLElement | null> | null;
    /** The Set to create into, outranking the filter and last-used Set. */
    setId?: string | null;
  }) => Promise<void>;
  readonly openEdit: (input: {
    trigger?: HTMLElement | null;
    setId: string;
    tokenId: TokenId;
    path: string;
    anchor: DOMRect | null;
  }) => Promise<void>;
  readonly close: () => Promise<boolean>;
  /** The open editor registers its flush here; returns the unregister. */
  readonly registerFlush: (flush: TokenEditorFlush) => () => void;
}

/**
 * Which Token the editor is open on. A different target mints a new `key`, so the
 * caller remounts the editor (reset-with-key) instead of re-seeding a draft.
 *
 * An edit previews live and commits on close, so REPLACING the open editor —
 * another pill, "+ Token", close — first awaits its
 * flush: a valid pending edit is committed (an invalid one is discarded)
 * before the next editor mounts and seeds from the store.
 */
export function useTokenEditor(): TokenEditorController {
  const doc = useWorkspaceDoc();
  const [target, setTarget] = useState<TokenEditorTarget | null>(null);
  const currentTarget = useRef<TokenEditorTarget | null>(null);
  const revision = useRef(0);
  const pending = useRef<{
    identity: string;
    trigger: HTMLElement | null;
  } | null>(null);
  const publish = useCallback((next: TokenEditorTarget | null) => {
    currentTarget.current = next;
    setTarget(next);
  }, []);
  const nextKey = useRef(0);
  const flushes = useRef(new Set<TokenEditorFlush>());

  const registerFlush = useCallback((flush: TokenEditorFlush) => {
    flushes.current.add(flush);
    return () => {
      flushes.current.delete(flush);
    };
  }, []);

  const settle = useCallback(async () => {
    for (const flush of [...flushes.current]) {
      if (!(await flush())) return false;
    }
    return true;
  }, []);

  const prepareTarget = useCallback(
    async (identity: string, trigger: HTMLElement | null) => {
      const request = ++revision.current;
      pending.current = { identity, trigger };
      try {
        return (await settle()) && request === revision.current;
      } finally {
        if (request === revision.current) pending.current = null;
      }
    },
    [settle],
  );

  const keepCurrentTarget = useCallback(() => {
    if (pending.current) {
      revision.current += 1;
      pending.current = null;
    }
  }, []);

  const openCreate = useCallback<TokenEditorController['openCreate']>(
    async (input) => {
      const trigger =
        input.trigger ?? input.returnFocus?.current ?? activeTrigger();
      const current = currentTarget.current;
      const identity = JSON.stringify([
        'create',
        input.type,
        input.prefix,
        input.setId,
      ]);
      if (
        current?.mode === 'create' &&
        trigger !== null &&
        current.trigger === trigger &&
        current.type === input.type &&
        current.prefix === input.prefix &&
        current.setId === input.setId
      ) {
        keepCurrentTarget();
        return;
      }
      if (
        pending.current?.identity === identity &&
        pending.current.trigger === trigger
      )
        return;
      if (!(await prepareTarget(identity, trigger))) return;
      nextKey.current += 1;
      publish({
        mode: 'create',
        trigger,
        key: nextKey.current,
        type: input.type,
        prefix: input.prefix,
        anchor: input.anchor,
        value: input.value ?? null,
        onCreated: input.onCreated ?? null,
        returnFocus: input.returnFocus ?? null,
        setId: input.setId,
      });
    },
    [prepareTarget, keepCurrentTarget, publish],
  );
  const openEdit = useCallback<TokenEditorController['openEdit']>(
    async (input) => {
      const trigger = input.trigger ?? activeTrigger();
      const current = currentTarget.current;
      if (
        current?.mode === 'edit' &&
        current.tokenId === input.tokenId &&
        current.setId === input.setId &&
        current.path === input.path &&
        trigger !== null &&
        current.trigger === trigger
      ) {
        keepCurrentTarget();
        return;
      }
      const identity = `edit:${input.tokenId}`;
      if (pending.current?.identity === identity) return;
      if (!(await prepareTarget(identity, trigger))) return;
      // Read the target's current location after settling the previous draft.
      const located = doc.tokenStore.getTokenLocation(input.tokenId);
      const location =
        located.kind === 'Found'
          ? located.location
          : { setId: input.setId, path: input.path };
      nextKey.current += 1;
      publish({
        mode: 'edit',
        key: nextKey.current,
        ...input,
        trigger,
        setId: location.setId,
        path: location.path,
      });
    },
    [doc, prepareTarget, keepCurrentTarget, publish],
  );
  const close = useCallback(async () => {
    const request = ++revision.current;
    pending.current = null;
    if (!(await settle()) || request !== revision.current) return false;
    publish(null);
    return true;
  }, [settle, publish]);
  return { target, openCreate, openEdit, close, registerFlush };
}

function activeTrigger(): HTMLElement | null {
  const element = document.activeElement;
  return element instanceof HTMLElement &&
    element !== document.body &&
    element !== document.documentElement
    ? element
    : null;
}
