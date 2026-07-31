import { createNode, type BaseNode } from "@repo/engine/nodes";
import type { CandidateNodeInput } from "./candidateOperation";

/**
 * Build the node one `insertNode` candidate materializes to, WITHOUT touching a
 * graph. Validation reads it to answer structural questions about the node
 * (what it may hold, where it may be placed) against exactly the node the
 * commit will insert — one builder, so the two passes cannot diverge.
 *
 * A text node's `doc` is a live `Y.XmlFragment` that the candidate cannot
 * author, so it always comes from the factory defaults rather than the payload.
 */
export function buildCandidateNode(input: CandidateNodeInput): BaseNode {
  const defaults = createNode(input.type, {
    transform: structuredClone(input.components.transform),
  });
  return {
    id: input.id,
    type: input.type,
    name: input.name,
    parentId: input.parentId,
    components: {
      ...structuredClone(input.components),
      ...(input.type === "text" && defaults.components.text
        ? { text: defaults.components.text }
        : {}),
    },
  };
}
