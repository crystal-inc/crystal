import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getToastsSnapshot } from '@repo/ui-kit/feedback/notify';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';
import { PendingPromptBridge } from '@/features/editor/templates/primary/PendingPromptBridge';
import { ATTACHMENTS_NOT_SENT_NOTICE } from '@/features/editor/templates/primary/WorkSpaceContext';
import {
  hasPendingEditorPrompt,
  setPendingEditorPrompt,
  type PendingEditorPromptOptions,
} from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import { attachmentReference } from '@/features/agent/domain/agentDraft';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

vi.mock(
  '@/features/editor/core/workspace/documentSync/DocumentSyncProvider',
  () => ({ useDocumentSync: () => null }),
);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const brief: AiAttachmentRef = {
  id: 'attachment-brief',
  name: 'brief.png',
  kind: 'image',
  file: { name: 'brief.png', toFile: async () => new File([], 'brief.png') },
};

const view = () =>
  screen.getByRole('status', { name: 'Workspace view' }).textContent;

/** The editor's work space with the bridge, the moment a file opened from the dashboard mounts. */
async function openFileWithPendingPrompt(
  fake: ReturnType<typeof createFakeAgentSessionService>,
  text: string,
  modelId?: string,
  options?: PendingEditorPromptOptions,
) {
  return renderWithProductData(
    <WorkSpaceHarness>
      <PendingPromptBridge />
      <WorkSpaceProbe />
    </WorkSpaceHarness>,
    {
      agentService: fake.service,
      setup: (doc) => {
        setPendingEditorPrompt(doc.id, text, {
          modelId,
          attachments: [brief],
          ...options,
        });
      },
    },
  );
}

describe('pending prompt bridge', () => {
  it('creates the first session with the model selected on the dashboard', async () => {
    const selected = {
      ...SCRIPTED_MODEL,
      id: 'crystal:selected',
      displayName: 'Selected model',
    };
    const fake = createFakeAgentSessionService({
      models: [SCRIPTED_MODEL, selected],
    });
    const { doc } = await openFileWithPendingPrompt(
      fake,
      'Build a dashboard',
      selected.id,
    );

    await waitFor(() => expect(view()).toBe('chat:s1'));
    expect(fake.service.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: doc.id, model: selected }),
    );
    expect(fake.service.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 's1', text: 'Build a dashboard' }),
    );
  });

  it('starts the new file’s chat with the files picked for the prompt', async () => {
    const fake = createFakeAgentSessionService();
    const { doc } = await openFileWithPendingPrompt(
      fake,
      `Use ${attachmentReference(brief.id)} as the hero`,
    );
    await waitFor(() => expect(view()).toBe('chat:s1'));
    expect(hasPendingEditorPrompt(doc.id)).toBe(false);
    expect(fake.service.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: doc.id, model: SCRIPTED_MODEL }),
    );
    expect(fake.service.sendMessage).toHaveBeenCalledOnce();
    expect(fake.service.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 's1',
        text: 'Use [F1] as the hero',
        attachments: [brief],
      }),
    );
  });

  it('starts code import with its folder and a device model', async () => {
    const deviceModel = {
      ...SCRIPTED_MODEL,
      id: 'device:test:local',
      executionLocation: 'device' as const,
    };
    const folder: AiAttachmentRef = {
      id: 'attachment-project',
      name: 'app',
      path: '/projects/app',
      kind: 'folder',
    };
    const fake = createFakeAgentSessionService({
      models: [SCRIPTED_MODEL, deviceModel],
    });
    const { doc } = await openFileWithPendingPrompt(
      fake,
      `Import ${attachmentReference(folder.id)}`,
      'previous-device-model',
      { attachments: [folder], requiresLocalFolder: true },
    );
    await waitFor(() => expect(view()).toBe('chat:s1'));
    expect(fake.service.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: doc.id, model: deviceModel }),
    );
    expect(fake.service.sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ text: 'Import [F1]', attachments: [folder] }),
    );
  });

  it('keeps the import until a device model is available, then sends it once', async () => {
    const fake = createFakeAgentSessionService();
    const folder: AiAttachmentRef = {
      id: 'folder',
      kind: 'folder',
      name: 'app',
      path: '/projects/app',
    };
    const { doc } = await openFileWithPendingPrompt(
      fake,
      `Import ${attachmentReference(folder.id)}`,
      undefined,
      { attachments: [folder], requiresLocalFolder: true },
    );
    await waitFor(() => expect(fake.service.listModels).toHaveBeenCalled());
    expect(hasPendingEditorPrompt(doc.id)).toBe(true);
    expect(fake.service.createSession).not.toHaveBeenCalled();
    expect(fake.service.sendMessage).not.toHaveBeenCalled();

    const deviceModel = {
      ...SCRIPTED_MODEL,
      id: 'device:test:local',
      executionLocation: 'device' as const,
    };
    await act(async () => fake.setModels([SCRIPTED_MODEL, deviceModel]));
    await waitFor(() => expect(view()).toBe('chat:s1'));
    expect(fake.service.sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ text: 'Import [F1]', attachments: [folder] }),
    );
    expect(hasPendingEditorPrompt(doc.id)).toBe(false);
  });

  it('preserves the folder in the created chat when the first send fails', async () => {
    const deviceModel = {
      ...SCRIPTED_MODEL,
      id: 'device:test:local',
      executionLocation: 'device' as const,
    };
    const fake = createFakeAgentSessionService({ models: [deviceModel] });
    const folder: AiAttachmentRef = {
      id: 'folder',
      kind: 'folder',
      name: 'app',
      path: '/projects/app',
    };
    const text = `Import ${attachmentReference(folder.id)}`;
    vi.mocked(fake.service.sendMessage).mockRejectedValueOnce(
      new TypeError('Failed to fetch'),
    );
    const { doc } = await openFileWithPendingPrompt(
      fake,
      text,
      deviceModel.id,
      {
        attachments: [folder],
        requiresLocalFolder: true,
      },
    );
    await waitFor(() => expect(view()).toBe('chat:s1'));
    expect(fake.service.createSession).toHaveBeenCalledOnce();
    expect(
      fake.service.drafts.get(doc.id, 's1').store.getState(),
    ).toMatchObject({ text, attachments: [folder] });
  });

  it('sends the prompt without its files where the agent takes none, and says so', async () => {
    const fake = createFakeAgentSessionService();
    fake.service.attachmentsAvailable = () => false;
    await openFileWithPendingPrompt(
      fake,
      `Use ${attachmentReference(brief.id)} as the hero`,
    );
    await waitFor(() => expect(view()).toBe('chat:s1'));
    const sent = vi.mocked(fake.service.sendMessage).mock.calls[0]![0];
    expect(sent.text).toBe('Use  as the hero');
    expect(sent.attachments).toBeUndefined();
    expect(getToastsSnapshot().map((toast) => toast.message)).toContain(
      ATTACHMENTS_NOT_SENT_NOTICE,
    );
  });

  it('starts nothing for files alone where the agent takes none, and says so', async () => {
    const fake = createFakeAgentSessionService();
    fake.service.attachmentsAvailable = () => false;
    const { doc } = await openFileWithPendingPrompt(
      fake,
      attachmentReference(brief.id),
    );
    await waitFor(() => expect(hasPendingEditorPrompt(doc.id)).toBe(false));
    await waitFor(() =>
      expect(getToastsSnapshot().map((toast) => toast.message)).toContain(
        ATTACHMENTS_NOT_SENT_NOTICE,
      ),
    );
    expect(fake.service.createSession).not.toHaveBeenCalled();
    expect(view()).toBe('new-chat');
  });
});
