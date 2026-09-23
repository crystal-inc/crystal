import { browser } from '@wdio/globals';
import { evidenceObject } from './liveRunEvidence.ts';

/** Authenticated public reads only. Session credentials never leave the browser. */
export async function readLiveRunSnapshot(
  documentId: string,
  runId: string | null,
): Promise<Record<string, unknown> | null> {
  const result = await browser.executeAsync(
    (
      documentId: string,
      runId: string | null,
      done: (value?: { error?: string; value?: unknown }) => void,
    ) => {
      void (async () => {
        const session = await fetch('/auth/session', {
          credentials: 'include',
          signal: AbortSignal.timeout(15_000),
        });
        if (!session.ok) throw new Error(`AUTH_SESSION_HTTP_${session.status}`);
        const authority = await session.json();
        if (typeof authority.csrfToken !== 'string')
          throw new Error('AUTH_SESSION_CSRF_MISSING');
        const method = runId === null ? 'locateResumable' : 'snapshot';
        const input =
          runId === null
            ? { schemaVersion: 1, workspaceId: documentId, documentId }
            : { schemaVersion: 1, runId };
        const response = await fetch(`/rpc/frontierRun/${method}`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'x-crystal-csrf': authority.csrfToken,
          },
          body: JSON.stringify({ json: input }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok)
          throw new Error(`LIVE_READ_${method}_HTTP_${response.status}`);
        const envelope = await response.json();
        done({ value: envelope.json });
      })().catch((error: unknown) =>
        done({
          error: error instanceof Error ? error.message : 'LIVE_READ_FAILED',
        }),
      );
    },
    documentId,
    runId,
  );
  if (result === undefined) throw new Error('LIVE_READ_EMPTY');
  if (result.error !== undefined) throw new Error(result.error);
  const value = evidenceObject(result.value);
  if (runId !== null) return value;
  if (value.kind === 'NONE') return null;
  if (value.kind !== 'FOUND') throw new Error('LIVE_LOCATOR_INVALID');
  return evidenceObject(evidenceObject(value.record).snapshot);
}

export async function readLiveUiEvidence() {
  return browser.execute(() => {
    const conversation = document.querySelector(
      '[aria-label="AI conversation"]',
    );
    const transcript = conversation?.querySelector(
      '[aria-label="Conversation"]',
    );
    const items = Array.from(
      transcript?.querySelectorAll('[data-transcript-item-kind]') ?? [],
    );
    // Durable messages precede retained streamed delegation cards in the UI.
    // The last message, not the last transcript item, is the final response.
    const lastMessage = items
      .filter(
        (item) => item.getAttribute('data-transcript-item-kind') === 'message',
      )
      .at(-1);
    const timing = Array.from(
      transcript?.querySelectorAll('[role="timer"]') ?? [],
    ).at(-1);
    return {
      conversation: {
        timingLabel: timing?.textContent?.trim() ?? '',
        stopAvailable:
          conversation?.querySelector('[aria-label="Stop generation"]') !==
          null,
        activeActivityCount:
          transcript?.querySelectorAll(
            '[data-agent-activity-status="in-progress"]',
          ).length ?? 0,
        alertCount:
          conversation?.querySelectorAll('[role="alert"]').length ?? 0,
        noticeCount:
          transcript?.querySelectorAll('[data-conversation-status]').length ??
          0,
        errorDiagnosticCount:
          conversation?.querySelectorAll(
            '[aria-label="Agent diagnostics"] .text-danger',
          ).length ?? 0,
        assistantFinalPresent:
          lastMessage?.getAttribute('data-message-role') === 'assistant' &&
          (lastMessage.textContent?.trim().length ?? 0) > 0,
      },
      path: window.location.pathname,
      transcript:
        document
          .querySelector('[aria-label="Conversation"]')
          ?.textContent?.slice(0, 24_000) ?? '',
      delegationCount: document.querySelectorAll(
        '[data-transcript-item-kind="delegation"]',
      ).length,
      diagnostics:
        document
          .querySelector('[aria-label="Agent diagnostics"]')
          ?.textContent?.slice(0, 4_000) ?? '',
      result:
        document
          .querySelector('[aria-label="Design run result"]')
          ?.textContent?.slice(0, 4_000) ?? '',
      layers: Array.from(
        document.querySelectorAll<HTMLElement>(
          '[aria-label="Canvas scene"] [role="treeitem"]',
        ),
      )
        .slice(0, 2_000)
        .map((element) => ({
          id: element.dataset.nodeId ?? '',
          name: element.getAttribute('aria-label') ?? '',
          width: Number.parseFloat(element.style.width),
          height: Number.parseFloat(element.style.height),
        })),
      layerRows: Array.from(
        document.querySelectorAll('[role="treeitem"][data-layer-key]'),
      )
        .slice(0, 2_000)
        .map((element) => ({
          key: element.getAttribute('data-layer-key'),
          name: element.getAttribute('aria-label'),
        })),
    };
  });
}
