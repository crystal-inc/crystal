import type { SourceImportTokens } from '@repo/engine/import';
import { createTokenId, type Token } from '@repo/engine/tokens';
import { generateId } from '@repo/shared';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../mutations';
import { setPropertySource } from '../operations/values/setPropertySource';

/** Adds an import's tokens to the document as a set of their own. */
export function writeSourceTokens(
  mutation: WorkspaceMutationContext,
  { set, tokens }: SourceImportTokens,
): void {
  const store = mutation.tokens();
  const id = generateId();
  const taken = new Set([...store.getSets().values()].map(({ name }) => name));
  let name = set;
  for (let copy = 2; taken.has(name); copy += 1) name = `${set} ${copy}`;
  const added = store.addSet({
    id,
    name,
    tokens: Object.fromEntries(
      tokens.map(({ path, type, source }) => {
        const tokenId = createTokenId();
        const token = {
          id: tokenId,
          setId: id,
          path,
          name: path,
          type,
          value: { type, source },
        } as Token;
        return [tokenId, token];
      }),
    ),
  });
  if (!added.ok)
    throw new Error(`The imported tokens were refused: ${added.reason}`);
}

/**
 * Binds the nodes already written to those tokens, one property a step, through the same
 * operation as the editor's own binding. One it refuses stays a plain value.
 */
export function* bindSourceTokens(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  { bindings }: SourceImportTokens,
  pageOf: ReadonlyMap<string, string>,
): Generator<void, void, void> {
  for (const { nodeId, target, path, modifier } of bindings) {
    const pageId = pageOf.get(nodeId);
    if (pageId === undefined) continue;
    const isText =
      mutation.scene(pageId).getNode(nodeId)?.components.text !== undefined;
    setPropertySource(doc, mutation, {
      pageId,
      sceneTarget: { kind: 'node', nodeId },
      bindingTarget: target,
      authoredSource: `{${path}}`,
      ...(modifier ? { modifier } : {}),
      ...(isText && target.kind === 'fill' ? { textFillScope: true } : {}),
    });
    yield;
  }
}
