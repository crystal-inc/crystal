import { createStore } from 'zustand/vanilla';
import {
  splitAgentDraft,
  type CanvasReferenceDraftState,
} from '../domain/agentDraft';
import {
  AGENT_DRAFT_TTL_MS,
  agentDraftStorageKey,
  pruneExpiredAgentDrafts,
  readSavedAgentDraft,
  saveAgentDraft,
} from './agentComposerDraftStorage';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

interface ComposerDraftState {
  readonly text: string;
  readonly attachments: readonly AiAttachmentRef[];
}

function referencedAttachmentIds(text: string): Set<string> {
  return new Set(
    splitAgentDraft(text).flatMap((part) =>
      typeof part !== 'string' && 'id' in part ? [part.id] : [],
    ),
  );
}

function createComposerDraft(initialText: string, storageKey?: string) {
  const saved = storageKey ? readSavedAgentDraft(storageKey) : undefined;
  const store = createStore<ComposerDraftState>(() => ({
    text: saved?.text ?? initialText,
    attachments: [],
  }));
  const canvasReferenceState: CanvasReferenceDraftState = {
    submittedIds: null,
  };
  const previews = new Map<string, string>();
  const pendingPreviews = new Map<string, Promise<void>>();
  let retired = false;
  let expiry: ReturnType<typeof setTimeout> | undefined;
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
  const scheduleExpiry = (expiresAt: number) => {
    expiry = setTimeout(
      () => {
        for (const id of previews.keys()) releasePreview(id);
        canvasReferenceState.submittedIds = null;
        canvasReferenceState.provisional = null;
        store.setState({ text: '', attachments: [] });
        if (storageKey) readSavedAgentDraft(storageKey);
      },
      Math.max(0, expiresAt - Date.now()),
    );
  };
  if (saved) scheduleExpiry(saved.expiresAt);

  const persist = (text: string) => {
    if (!storageKey) return;
    clearTimeout(expiry);
    const expiresAt = Date.now() + AGENT_DRAFT_TTL_MS;
    saveAgentDraft(
      storageKey,
      canvasReferenceState.provisional?.baseText ?? text,
      expiresAt,
    );
    if (text) scheduleExpiry(expiresAt);
  };
  return {
    store,
    canvasReferenceState,
    setText(next: string | ((current: string) => string)) {
      if (retired) return;
      const current = store.getState().text;
      const text = typeof next === 'function' ? next(current) : next;
      persist(text);
      if (text !== current) store.setState({ text });
    },
    setAttachments,
    /** Hands the canvas references this draft submitted to the session it opened. */
    moveSubmittedReferencesTo(target: CanvasReferenceDraftState) {
      target.submittedIds = canvasReferenceState.submittedIds;
      canvasReferenceState.submittedIds = null;
    },
    /** Puts `text` ahead of what is typed already, once, and never replaces it. */
    prependText(text: string) {
      const current = store.getState().text;
      const prefix = text + '\n';
      if (current === text || current.startsWith(prefix)) {
        this.setText(current);
        return;
      }
      const { provisional } = canvasReferenceState;
      if (provisional) provisional.baseText = prefix + provisional.baseText;
      this.setText(current ? prefix + current : text);
    },
    /**
     * Empty the composer the moment a draft is submitted, before the server has
     * taken it. The saved copy stays until `commit`, so a reload in between keeps
     * the text; `rollback` puts a refused draft back, beside anything typed since.
     */
    beginSubmission(
      text: string,
      attachments: readonly AiAttachmentRef[],
    ): { commit(): void; rollback(): void } {
      const before = store.getState();
      if (retired || before.text.trim() !== text.trim())
        return {
          commit: () => this.acceptSubmission(text, attachments),
          rollback() {},
        };
      store.setState({ text: '', attachments: [] });
      let settled = false;
      return {
        commit: () => {
          if (settled || retired) return;
          settled = true;
          const current = store.getState();
          if (current.text === '') persist('');
          const references = referencedAttachmentIds(current.text);
          const present = new Set(current.attachments.map((file) => file.id));
          const reused = before.attachments.filter(
            (file) => references.has(file.id) && !present.has(file.id),
          );
          if (reused.length > 0) {
            setAttachments([...reused, ...current.attachments]);
          } else {
            for (const file of before.attachments)
              if (!present.has(file.id)) releasePreview(file.id);
          }
        },
        rollback: () => {
          if (settled || retired) return;
          settled = true;
          const current = store.getState();
          if (current.text === '' && current.attachments.length === 0) {
            store.setState({
              text: before.text,
              attachments: before.attachments,
            });
            return;
          }
          this.prependText(before.text);
          const present = new Set(current.attachments.map((file) => file.id));
          store.setState({
            attachments: [
              ...before.attachments.filter((file) => !present.has(file.id)),
              ...current.attachments,
            ],
          });
        },
      };
    },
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
      const referencedIds = referencedAttachmentIds(current.text);
      const nextAttachments = !sameAttachments
        ? current.attachments
        : sameText
          ? []
          : current.attachments.filter((file) => referencedIds.has(file.id));
      const retainedIds = new Set(nextAttachments.map((file) => file.id));
      for (const id of previews.keys())
        if (!retainedIds.has(id)) releasePreview(id);
      if (sameText) persist('');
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
        attachment.kind === 'folder' ||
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
      clearTimeout(expiry);
      for (const id of previews.keys()) releasePreview(id);
      pendingPreviews.clear();
      store.setState({ text: '', attachments: [] });
    },
  };
}

/** Text survives service restarts on this device. File handles stay in memory. */
export function createAgentComposerDrafts(accountId?: string) {
  if (accountId) pruneExpiredAgentDrafts();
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
        const storageKey =
          accountId && documentId
            ? agentDraftStorageKey(accountId, documentId, sessionId)
            : undefined;
        draft = createComposerDraft(initialText, storageKey);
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
