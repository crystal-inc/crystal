import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { sha256 } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { CodeSourceSection } from '@/features/code-link/ui/CodeSourceSection';
import {
  browserProjectFolder,
  rememberBrowserFolder,
} from '@/features/code-link/application/browserProjectFolder';

it('shows the selected layer’s saved file and line and reads the chosen source as text', async () => {
  const user = userEvent.setup();
  const doc = await WorkspaceTesting.open({
    workspaceId: crypto.randomUUID(),
    backend: 'yjs',
  });
  const source = 'first\n<button>Buy</button>\nlast';
  const file = new File([source], 'App.tsx');
  Object.defineProperties(file, {
    webkitRelativePath: { value: 'shop/src/App.tsx' },
    text: { value: async () => source },
  });
  rememberBrowserFolder(doc, 'p', browserProjectFolder([file]));
  const location = {
    projectId: 'p',
    name: 'shop',
    origin: 'folder',
    file: 'src/App.tsx',
    fileHash: sha256(source),
    line: 2,
    start: 6,
    end: 26,
  };
  doc.pluginData.writeShared({
    targetId: 'button',
    namespace: 'crystal.source-project',
    key: 'location',
    value: JSON.stringify(location),
  });
  const view = (id: string, workspace = doc) => (
    <WorkspaceDocProvider value={workspace}>
      <CodeSourceSection nodeId={id} />
    </WorkspaceDocProvider>
  );
  const mounted = render(view('button'));
  expect(screen.getByText('src/App.tsx:2')).toBeDefined();
  await user.click(screen.getByRole('button', { name: 'View source' }));
  expect(
    (await screen.findByLabelText('Source excerpt')).textContent,
  ).toContain('2  <button>Buy</button>');
  expect(screen.queryByRole('button', { name: 'Buy' })).toBeNull();
  const other = new File([source], 'App.tsx');
  Object.defineProperties(other, {
    webkitRelativePath: { value: 'wrong/src/App.tsx' },
    text: { value: async () => source },
  });
  mounted.rerender(view('other'));
  expect(screen.queryByLabelText('Source excerpt')).toBeNull();
  mounted.unmount();
  const reopened = await WorkspaceTesting.openFromUpdate(
    { workspaceId: doc.id },
    doc.captureSnapshot().update,
  );
  const restored = render(view('button', reopened));
  const picker = screen.getByLabelText<HTMLInputElement>(
    'Choose folder to view source',
    {
      selector: 'input',
    },
  );
  await user.upload(picker, other);
  expect((await screen.findByRole('status')).textContent).toContain(
    'original project folder',
  );
  expect(screen.queryByLabelText('Source excerpt')).toBeNull();
  restored.unmount();
  await reopened.destroy();
  await doc.destroy();
});
