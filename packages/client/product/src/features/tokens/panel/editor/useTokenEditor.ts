import { useCallback, useRef, useState } from 'react';
import type { TokenId, TokenType } from '@repo/engine/tokens';

export type TokenEditorTarget =
  | {
      readonly mode: 'create';
      readonly key: number;
      readonly anchor: DOMRect | null;
      readonly type: TokenType | null;
      readonly prefix: string | null;
    }
  | {
      readonly mode: 'edit';
      readonly key: number;
      readonly anchor: DOMRect | null;
      readonly setId: string;
      readonly tokenId: TokenId;
      readonly path: string;
    };

export interface TokenEditorController {
  readonly target: TokenEditorTarget | null;
  readonly openCreate: (input: {
    type: TokenType | null;
    prefix: string | null;
    anchor: DOMRect | null;
  }) => void;
  readonly openEdit: (input: {
    setId: string;
    tokenId: TokenId;
    path: string;
    anchor: DOMRect | null;
  }) => void;
  readonly close: () => void;
}

/**
 * Which Token the editor is open on. Every open mints a new `key`, so the
 * caller remounts the editor (reset-with-key) instead of re-seeding a draft.
 */
export function useTokenEditor(): TokenEditorController {
  const [target, setTarget] = useState<TokenEditorTarget | null>(null);
  const nextKey = useRef(0);
  const openCreate = useCallback<TokenEditorController['openCreate']>(
    (input) => {
      nextKey.current += 1;
      setTarget({ mode: 'create', key: nextKey.current, ...input });
    },
    [],
  );
  const openEdit = useCallback<TokenEditorController['openEdit']>((input) => {
    nextKey.current += 1;
    setTarget({ mode: 'edit', key: nextKey.current, ...input });
  }, []);
  const close = useCallback(() => setTarget(null), []);
  return { target, openCreate, openEdit, close };
}
