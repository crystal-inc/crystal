import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

/**
 * A first AI message written somewhere other than the editor — the dashboard's prompt — waiting
 * for the file it was written for to open.
 *
 * It is a hand-off, not a cache: at most one prompt waits at a time, keyed by the workspace it
 * belongs to. A chat launch consumes it once admitted, so a second visit never sends it twice. A prompt for a file that never opens is replaced by the next one.
 */
export interface PendingEditorPrompt {
  /** The composer's draft text, attachment references included (`[[attachment:<id>]]`). */
  readonly text: string;
  /** The model picked where the prompt was written, if that place offered a choice. */
  readonly modelId?: string;
  /**
   * Files picked with the prompt. Whether the new file's agent takes them is decided when the
   * chat starts, because the file did not exist when they were picked.
   */
  readonly attachments?: readonly AiAttachmentRef[];
  /** Starting the task requires a device agent and the selected folder. */
  readonly requiresLocalFolder?: true;
}

export type PendingEditorPromptOptions = Omit<PendingEditorPrompt, 'text'>;

let pending: (PendingEditorPrompt & { readonly workspaceId: string }) | null =
  null;

export function setPendingEditorPrompt(
  workspaceId: string,
  text: string,
  {
    modelId,
    attachments,
    requiresLocalFolder,
  }: PendingEditorPromptOptions = {},
) {
  const trimmed = text.trim();
  const files = attachments?.length ? [...attachments] : undefined;
  pending =
    trimmed.length > 0 || files
      ? {
          workspaceId,
          text: trimmed,
          ...(modelId ? { modelId } : {}),
          ...(files ? { attachments: files } : {}),
          ...(requiresLocalFolder ? { requiresLocalFolder } : {}),
        }
      : null;
}

/** The prompt waiting for this workspace, removed as it is returned. */
export function takePendingEditorPrompt(
  workspaceId: string,
): PendingEditorPrompt | null {
  if (pending?.workspaceId !== workspaceId) return null;
  const { workspaceId: _owner, ...prompt } = pending;
  pending = null;
  return prompt;
}

export function peekPendingEditorPrompt(
  workspaceId: string,
): PendingEditorPrompt | null {
  return pending?.workspaceId === workspaceId ? pending : null;
}

export function hasPendingEditorPrompt(workspaceId: string): boolean {
  return peekPendingEditorPrompt(workspaceId) !== null;
}
