import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { Editor } from '@/features/editor/ui/editor';

afterEach(cleanup);

it('renders editor content with a real document and surface', async () => {
  const { doc } = await renderWithDoc(
    <Editor.Provider>
      <p>Editor workspace</p>
    </Editor.Provider>,
  );
  expect(screen.getByText('Editor workspace')).toBeTruthy();
  cleanup();
  await doc.destroy();
});
