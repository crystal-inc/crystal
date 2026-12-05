import type { SceneTarget } from '@repo/engine/scene';
import {
  findReferences,
  type PropertySourceError,
  type TokenSetStatus,
} from '@repo/engine/tokens';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';
import { getNodeAwareResolutionSnapshot } from './effectiveTokenSnapshot';

/** The Set whose status keeps a referenced Token off layer Properties. */
export interface TokenSetPolicyRefusal {
  readonly path: string;
  readonly setName: string;
  readonly status: Exclude<TokenSetStatus, 'enabled'>;
}

/**
 * Was this Property source REFUSED by the document, or did it merely fail to
 * evaluate? The two look alike from the planner and are not degrees of one
 * thing.
 *
 * A source that cannot be evaluated right now — its Token was deleted, the
 * chain cycles, a percentage has no basis — is a legal declaration the world
 * has stopped cooperating with. It is kept, together with the value it last
 * produced, and diagnosed, because the world may cooperate again.
 *
 * A source the document FORBIDS at a Property is a different matter: the Token
 * it names lives in a Set whose status keeps it off layers. `reference-only`
 * says these Tokens are ingredients for other Tokens; `disabled` withdraws the
 * Set from the document's vocabulary entirely. Neither is a pending state a
 * layer can wait out, so there is no legal declaration to keep.
 *
 * Only two preparation failures can be a Set saying no. `reference-only` says
 * it outright. `missing-reference` is what a disabled Set looks like from
 * inside the engine, which resolves against a context that Set was never put
 * into — from there a withheld Token and a deleted one are the same absence,
 * and only the document, which assembled that context, can tell them apart.
 *
 * Returns `null` for every other failure, and for a name no Set is holding
 * back, so the caller's retain-and-diagnose path stays the default.
 */
export function tokenSetPolicyRefusal(
  doc: ValueSourceWorkspace,
  pageId: string,
  sceneTarget: SceneTarget,
  authoredSource: string,
  error: PropertySourceError,
): TokenSetPolicyRefusal | null {
  if (error.code !== 'reference-only' && error.code !== 'missing-reference') {
    return null;
  }
  // Statuses are read from the same node-aware snapshot the preparation used,
  // so a Token Theme — or a subtree's Token Theme override — that turns a Set
  // off counts exactly where it applies. The snapshot is cached per store
  // version and mode key, and this runs only on a failure, so the successful
  // path pays nothing.
  const { setStatuses } = getNodeAwareResolutionSnapshot(
    doc,
    pageId,
    sceneTarget,
  );
  for (const path of findReferences(authoredSource)) {
    for (const [setId, status] of setStatuses) {
      if (status === 'enabled') continue;
      // A name claimed by the Set counts even when the claim is contested: a
      // conflicted path is still a path this Set is holding back.
      if (doc.tokenStore.getTokenAtPath(setId, path).kind === 'Missing') {
        continue;
      }
      return {
        path,
        status,
        setName: doc.tokenStore.getSet(setId)?.name ?? setId,
      };
    }
  }
  return null;
}

/**
 * What the designer is told. The engine's own wording for a disabled Set is
 * "does not exist", which is false where it matters most — the chip they just
 * clicked is right there in the panel — so the refusal names the Set and its
 * status instead.
 */
export function tokenSetPolicyRefusalMessage(
  refusal: TokenSetPolicyRefusal,
): string {
  return `Token '${refusal.path}' belongs to '${refusal.setName}', a ${refusal.status} Set`;
}
