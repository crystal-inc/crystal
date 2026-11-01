import { createStore } from 'zustand/vanilla';
import { splitAgentDraft } from '../domain/agentDraft';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

interface ComposerDraftState {
  readonly text: string;
  readonly attachments: readonly AiAttachmentRef[];
}

function createComposerDraft(initialText: string) {
  const store = createStore<ComposerDraftState>(() => ({
    text: initialText,
    attachments: [],
  }));
  const previews = new Map<string, string>();
  const pendingPreviews = new Map<string, Promise<void>>();
  let retired = false;
  const releasePreview = (id: string) => {
    const url = previews.get(id);
    if (url) URL.revokeObjectURL(url);
    previews.delete(id);
  };
  const setAttachments = (attachments: readonly AiAttachmentRef[]) => {
    if (retired) return;
    const ids = new Set(attachments.map((file) => file.id));
    for (const id of previews.keys()) if (!ids.has(id)) releasePreview(id);
    store.setState({ attachments });
  };
  return {
    store,
    setText(next: string | ((current: string) => string)) {
      if (!retired)
        store.setState({
          text: typeof next === 'function' ? next(store.getState().text) : next,
        });
    },
    setAttachments,
    /** Retire a submitted draft as one unit; a newer draft owns both its text and files. */
    acceptSubmission(text: string, attachments: readonly AiAttachmentRef[]) {
      if (retired) return;
      const current = store.getState();
      const sameAttachments =
        current.attachments.length === attachments.length &&
        current.attachments.every(
          (file, index) => file.id === attachments[index]?.id,
        );
      const sameText = current.text.trim() === text.trim();
      const referencedIds = new Set(
        splitAgentDraft(current.text).flatMap((part) =>
          typeof part === 'string' ? [] : [part.id],
        ),
      );
      const nextAttachments = !sameAttachments
        ? current.attachments
        : sameText
          ? []
          : current.attachments.filter((file) => referencedIds.has(file.id));
      const retainedIds = new Set(nextAttachments.map((file) => file.id));
      for (const id of previews.keys())
        if (!retainedIds.has(id)) releasePreview(id);
      store.setState({
        text: sameText ? '' : current.text,
        attachments: nextAttachments,
      });
    },
    async resolvePreview(attachment: AiAttachmentRef): Promise<string | null> {
      await this.loadPreview(attachment);
      return previews.get(attachment.id) ?? null;
    },
    loadPreview(attachment: AiAttachmentRef) {
      if (
        retired ||
        attachment.path ||
        attachment.kind === 'link' ||
        !attachment.file ||
        typeof URL.createObjectURL !== 'function' ||
        previews.has(attachment.id)
      )
        return;
      const pending = pendingPreviews.get(attachment.id);
      if (pending) return pending;
      const request = attachment.file
        .toFile()
        .then((file) => {
          const current = store.getState().attachments;
          if (
            retired ||
            !current.some(
              (item) =>
                item.id === attachment.id && item.file === attachment.file,
            )
          )
            return;
          const previewUrl = URL.createObjectURL(file);
          previews.set(attachment.id, previewUrl);
          setAttachments(
            current.map((item) =>
              item.id === attachment.id ? { ...item, previewUrl } : item,
            ),
          );
        })
        .catch(() => undefined)
        .finally(() => {
          pendingPreviews.delete(attachment.id);
        });
      pendingPreviews.set(attachment.id, request);
      return request;
    },
    dispose() {
      retired = true;
      for (const id of previews.keys()) releasePreview(id);
      pendingPreviews.clear();
      store.setState({ text: '', attachments: [] });
    },
  };
}

/** Unsent composer state survives editor/chat navigation, scoped to the signed-in agent service. */
export function createAgentComposerDrafts() {
  const documents = new Map<
    string,
    Map<string | null, ReturnType<typeof createComposerDraft>>
  >();
  return {
    get(documentId: string, sessionId: string | null, initialText = '') {
      let sessions = documents.get(documentId);
      if (!sessions) {
        sessions = new Map();
        documents.set(documentId, sessions);
      }
      let draft = sessions.get(sessionId);
      if (!draft) {
        draft = createComposerDraft(initialText);
        sessions.set(sessionId, draft);
      }
      return draft;
    },
    clear() {
      for (const sessions of documents.values())
        for (const draft of sessions.values()) draft.dispose();
      documents.clear();
    },
  };
}

export type AgentComposerDrafts = ReturnType<typeof createAgentComposerDrafts>;
