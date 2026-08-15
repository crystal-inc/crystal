import { generateId } from '@repo/shared';
import {
  createVariableId,
  type Variable,
  type VariableId,
  type VariableSetCreateResult,
  type VariableWriteResult,
} from '@repo/engine/variables';
import type { WorkspaceMutationContext } from '../../mutations';

const GLOBAL_SET_NAME = 'Global';

export interface CreateTokenInput {
  readonly selectedSetId: string | null;
  readonly tokenId?: VariableId | string;
  readonly path: string;
  readonly token: Variable;
}

export type CreateTokenFailure =
  | {
      readonly ok: false;
      readonly error: {
        readonly code: 'missing-set' | 'global-set-conflict';
        readonly setId?: string;
        readonly conflictingIds?: readonly string[];
      };
    }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: 'create-set-failed';
        readonly cause: Exclude<VariableSetCreateResult, { readonly ok: true }>;
      };
    }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: 'create-token-failed';
        readonly cause: Exclude<VariableWriteResult, { readonly ok: true }>;
      };
    };

export type CreateTokenResult =
  | {
      readonly ok: true;
      readonly setId: string;
      readonly tokenId: VariableId;
      readonly createdSet: boolean;
    }
  | CreateTokenFailure;

/**
 * Create a Token in the selected Set, or lazily create `Global` together with
 * the first Token. The caller owns the surrounding Workspace action so Set +
 * Token land in one undo item and any thrown action failure rolls both back.
 */
export function createToken(
  mutation: WorkspaceMutationContext,
  input: CreateTokenInput,
): CreateTokenResult {
  const store = mutation.variables();
  const tokenId = (input.tokenId ?? createVariableId()) as VariableId;
  const record = {
    ...input.token,
    id: tokenId,
    path: input.path,
    name: input.path,
  };

  if (input.selectedSetId !== null) {
    if (!store.getSet(input.selectedSetId)) {
      return {
        ok: false,
        error: { code: 'missing-set', setId: input.selectedSetId },
      };
    }
    return writeToken(store, input.selectedSetId, tokenId, record);
  }

  const matchingGlobalIds = [...store.getSets().values()]
    .filter((set) => set.name === GLOBAL_SET_NAME)
    .map((set) => set.id);
  if (matchingGlobalIds.length > 1) {
    return {
      ok: false,
      error: {
        code: 'global-set-conflict',
        conflictingIds: matchingGlobalIds,
      },
    };
  }
  const existingGlobalId = matchingGlobalIds[0];
  if (existingGlobalId) {
    return writeToken(store, existingGlobalId, tokenId, record);
  }

  const setId = generateId();
  const created = store.addSet({
    id: setId,
    name: GLOBAL_SET_NAME,
    variables: {
      [tokenId]: { ...record, setId },
    },
  });
  if (!created.ok) {
    return {
      ok: false,
      error: { code: 'create-set-failed', cause: created },
    };
  }
  return { ok: true, setId, tokenId, createdSet: true };
}

function writeToken(
  store: ReturnType<WorkspaceMutationContext['variables']>,
  setId: string,
  tokenId: VariableId,
  token: Variable & { readonly path: string },
): CreateTokenResult {
  const written = store.setVariable(setId, tokenId, {
    ...token,
    setId,
  });
  if (!written.ok) {
    return {
      ok: false,
      error: { code: 'create-token-failed', cause: written },
    };
  }
  return { ok: true, setId, tokenId, createdSet: false };
}
