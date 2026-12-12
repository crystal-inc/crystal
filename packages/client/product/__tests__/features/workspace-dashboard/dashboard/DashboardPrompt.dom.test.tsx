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
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../agent/_fakeAgentSessionService';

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

const agents: ReturnType<typeof createFakeAgentSessionService>[] = [];

function renderDashboard(
  catalog: WorkspaceCatalog,
  agent = createFakeAgentSessionService(),
) {
  agents.push(agent);
  window.history.replaceState(null, '', '/');
  const localServices = createTestProductServices();
  return render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          auth: signedInProductAuth(),
          agent: agent.service,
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
  // ProseMirror scrolls the caret after real keystrokes; jsdom has no range layout.
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  });
});

afterEach(() => {
  cleanup();
  agents.splice(0).forEach((agent) => agent.service.dispose());
  picker.files = null;
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  Reflect.deleteProperty(Range.prototype, 'getClientRects');
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
});

describe('Dashboard prompt', () => {
  it('places the editor model picker beside Send and hands off the selected model', async () => {
    const selected = {
      ...SCRIPTED_MODEL,
      id: 'crystal:selected',
      displayName: 'Selected model',
    };
    const agent = createFakeAgentSessionService({
      models: [SCRIPTED_MODEL, selected],
    });
    const fake = createFakeWorkspaceCatalog();
    renderDashboard(fake.catalog, agent);
    const user = userEvent.setup();

    const modelPicker = await screen.findByRole('combobox', {
      name: 'AI model',
    });
    await waitFor(() =>
      expect(modelPicker.getAttribute('aria-disabled')).not.toBe('true'),
    );
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send.parentElement?.contains(modelPicker)).toBe(true);
    expect(
      modelPicker.compareDocumentPosition(send) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await user.click(modelPicker);
    await user.click(
      screen.getByRole('option', { name: selected.displayName }),
    );
    screen.getByRole('textbox').focus();
    await user.keyboard('Build a dashboard');
    await user.click(send);

    await waitFor(() =>
      expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce(),
    );
    const created = await vi.mocked(fake.catalog.createWorkspace).mock
      .results[0]!.value;
    await waitFor(() => expect(hasPendingEditorPrompt(created.id)).toBe(true));
    expect(takePendingEditorPrompt(created.id)).toMatchObject({
      text: 'Build a dashboard',
      modelId: selected.id,
    });
  });

  it('keeps sending disabled when no model is available', async () => {
    const agent = createFakeAgentSessionService({ models: [] });
    const fake = createFakeWorkspaceCatalog();
    renderDashboard(fake.catalog, agent);
    const user = userEvent.setup();
    const input = await screen.findByRole('textbox');
    input.focus();
    await user.keyboard('Build a dashboard');

    expect(
      screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled'),
    ).toBe(true);
    await waitFor(() => expect(agent.service.listModels).toHaveBeenCalled());
    // With no agent the picker is the way in: its menu offers the set-up.
    const modelPicker = screen.getByRole('combobox', { name: 'AI model' });
    await waitFor(() =>
      expect(modelPicker.getAttribute('aria-disabled')).toBeNull(),
    );
    await user.keyboard('{Enter}');
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('disables send with no notice when the only model is signed out, and the picker opens', async () => {
    const agent = createFakeAgentSessionService({
      models: [
        {
          id: 'device:claude-code-cli:sonnet',
          displayName: 'Claude Sonnet',
          executionLocation: 'device',
          availability: 'unavailable',
          unavailableReason: 'agent.provider-not-authenticated',
        } as typeof SCRIPTED_MODEL,
      ],
    });
    const fake = createFakeWorkspaceCatalog();
    renderDashboard(fake.catalog, agent);
    const user = userEvent.setup();
    const input = await screen.findByRole('textbox');
    input.focus();
    await user.keyboard('Build a dashboard');
    await waitFor(() => expect(agent.service.listModels).toHaveBeenCalled());
    const modelPicker = screen.getByRole('combobox', { name: 'AI model' });
    await waitFor(() =>
      expect(modelPicker.getAttribute('aria-disabled')).toBeNull(),
    );
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Set up your agents')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled'),
    ).toBe(true);
    await user.click(modelPicker);
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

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
    // The tray draws each attachment as a #n thumbnail named by its file.
    expect(
      within(strip).getByRole('button', { name: 'Remove brief.png' }),
    ).toBeTruthy();
    expect(
      within(strip).getByRole('button', { name: 'Preview brief.png' }),
    ).toBeTruthy();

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
