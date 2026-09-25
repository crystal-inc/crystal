import type { CanvasSuggestion } from './continuation';

/** No truncation: a verifier must see the entire change that can be accepted. */
export function exactChangeEvidence(
  candidate: CanvasSuggestion,
): string | null {
  const common = {
    kind: candidate.kind ?? 'update',
    targetIds: candidate.targetIds,
    referenceIds: candidate.evidenceIds,
  };
  const change =
    candidate.kind === 'insert'
      ? { ...common, before: null, after: { nodes: candidate.nodes } }
      : {
          ...common,
          property: candidate.property,
          before:
            candidate.kind === 'style'
              ? JSON.parse(candidate.before)
              : candidate.before,
          after:
            candidate.kind === 'style'
              ? JSON.parse(candidate.after)
              : candidate.after,
          intents: candidate.intents,
        };
  const encoded = JSON.stringify(change);
  return encoded.length <= 32_000 ? encoded : null;
}
