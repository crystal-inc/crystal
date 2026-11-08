import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import '../../onboarding/_existingAccountRpc';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCatalog } from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  hasPendingEditorPrompt,
  takePendingEditorPrompt,
} from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import type { PickedFile } from '@/platform';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);
vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

const picker = vi.hoisted(() => ({
  files: null as readonly PickedFile[] | null,
}));
vi.mock('@/features/agent/application/pickAgentAttachmentFiles', () => ({
  pickAgentAttachmentFiles: vi.fn(async () => picker.files),
}));

function renderDashboard(catalog: WorkspaceCatalog) {
  window.history.replaceState(null, '', '/');
  const localServices = createTestProductServices();
  return render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          auth: signedInProductAuth(),
          agent: localServices.agent,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      })}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  picker.files = null;
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Dashboard prompt', () => {
  it('hands the files added to the prompt to the new file it opens', async () => {
    const brief: PickedFile = {
      name: 'brief.png',
      mediaType: 'image/png',
      toFile: async () => new File([], 'brief.png', { type: 'image/png' }),
    };
    picker.files = [brief];
    const fake = createFakeWorkspaceCatalog();
    renderDashboard(fake.catalog);
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole('button', { name: 'Add images or files' }),
    );
    const strip = await screen.findByLabelText('Attached files');
    expect(within(strip).getByText('brief.png')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce(),
    );
    const created = await vi.mocked(fake.catalog.createWorkspace).mock
      .results[0]!.value;
    await waitFor(() => expect(hasPendingEditorPrompt(created.id)).toBe(true));
    const prompt = takePendingEditorPrompt(created.id);
    expect(prompt?.attachments).toHaveLength(1);
    expect(prompt?.attachments?.[0]).toMatchObject({
      name: 'brief.png',
      kind: 'image',
      file: brief,
    });
    expect(prompt?.attachments?.[0]?.previewUrl).toBeUndefined();
    expect(prompt?.text).toMatch(/^\[\[attachment:[^\]]+\]\]$/);
  });
});
