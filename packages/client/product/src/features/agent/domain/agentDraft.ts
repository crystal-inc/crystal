import {
  canvasReference,
  hasAtMostCodePoints,
  splitCanvasReferences,
  type CanvasReference,
} from '@repo/api-contracts';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

export const AGENT_DRAFT_MAX_CHARS = 1_000_000;

/** A restored draft can be edited back within the limit without losing text. */
export function acceptsAgentDraftEdit(current: string, next: string): boolean {
  if (hasAtMostCodePoints(next, AGENT_DRAFT_MAX_CHARS) || next === current)
    return true;
  if (current.length <= AGENT_DRAFT_MAX_CHARS) return false;
  let currentLength = 0;
  for (const _character of current) currentLength++;
  return hasAtMostCodePoints(next, currentLength);
}

export interface CanvasReferenceDraftState {
  submittedIds: ReadonlySet<string> | null;
  /** The offset survives prepending a recovered message. The base is safe to save locally. */
  provisional?: { offsetFromEnd: number; baseText: string } | null;
}

export function restorableAgentDraftText(text: string): string {
  return splitAgentDraft(text)
    .map((part) => {
      if (typeof part === 'string') return part;
      return 'canvas' in part ? canvasReference(part.canvas) : '';
    })
    .join('');
}

/** Draft-only references keep identity when files are removed or reordered. */
export const attachmentReference = (id: string): string =>
  `[[attachment:${id}]]`;

export function splitAgentDraft(
  text: string,
): readonly (string | { id: string } | { canvas: CanvasReference })[] {
  return splitCanvasReferences(text).flatMap<
    string | { id: string } | { canvas: CanvasReference }
  >((part) =>
    typeof part === 'string' ? splitAttachments(part) : [{ canvas: part }],
  );
}

function splitAttachments(text: string): (string | { id: string })[] {
  const result: (string | { id: string })[] = [];
  let end = 0;
  for (const match of text.matchAll(/\[\[attachment:([^\]\n]+)\]\]/g)) {
    if (match.index > end) result.push(text.slice(end, match.index));
    result.push({ id: match[1] });
    end = match.index + match[0].length;
  }
  if (end < text.length) result.push(text.slice(end));
  return result;
}

function resolveDraftReferences(
  text: string,
  attachments: readonly AiAttachmentRef[],
  format: (file: AiAttachmentRef, index: number) => string,
  formatCanvas: (reference: CanvasReference) => string,
): string {
  return splitAgentDraft(text)
    .map((part) => {
      if (typeof part === 'string') return part;
      if ('canvas' in part) return formatCanvas(part.canvas);
      const index = attachments.findIndex((file) => file.id === part.id);
      const file = attachments[index];
      return file ? format(file, index) : '';
    })
    .join('');
}

type ResolveCanvasLabel = (reference: CanvasReference) => string;

/** Plain-text clipboard fallback retains names outside the application. */
export function agentDraftText(
  text: string,
  attachments: readonly AiAttachmentRef[],
): string {
  return resolveDraftReferences(
    text,
    attachments,
    (file, index) => `[${index + 1}: ${file.name}]`,
    ({ label }) => `[${label}]`,
  );
}

/** Stored message aliases correspond to the ordered file-mention metadata. */
export function agentMessageText(
  text: string,
  attachments: readonly AiAttachmentRef[],
  resolveCanvasLabel?: ResolveCanvasLabel,
): string {
  return resolveDraftReferences(
    text,
    attachments,
    (_file, index) => `[F${index + 1}]`,
    (reference) =>
      canvasReference({
        ...reference,
        label: resolveCanvasLabel?.(reference) ?? reference.label,
      }),
  );
}

export function removeDraftAttachment(text: string, id: string): string {
  return text.split(attachmentReference(id)).join('');
}
