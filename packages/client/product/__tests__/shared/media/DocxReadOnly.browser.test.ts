import JSZip from 'jszip';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { userEvent } from 'vitest/browser';
import { expect, it, vi } from 'vitest';
import { FileViewer } from '@/shared/file-preview/FileViewer';
import { documentFixture } from './documentFixtures';

async function trackedChangesFixture(): Promise<Blob> {
  const zip = await JSZip.loadAsync(
    await (await documentFixture('docx')).arrayBuffer(),
  );
  const xml = await zip.file('word/document.xml')!.async('string');
  const change = 'w:author="Reviewer" w:date="2026-01-01T00:00:00Z"';
  zip.file(
    'word/document.xml',
    xml.replace(
      '<w:sectPr>',
      `<w:p><w:r><w:t xml:space="preserve">Reviewed: </w:t></w:r><w:ins w:id="1" ${change}><w:r><w:t>added</w:t></w:r></w:ins><w:del w:id="2" ${change}><w:r><w:delText>removed</w:delText></w:r></w:del></w:p><w:sectPr>`,
    ),
  );
  return new Blob([await zip.generateAsync({ type: 'arraybuffer' })]);
}

it('keeps a document with tracked changes read-only', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  const src = URL.createObjectURL(await trackedChangesFixture());
  // The viewer skips its initial layout for automated browsers.
  const webdriver = vi
    .spyOn(navigator, 'webdriver', 'get')
    .mockReturnValue(false);
  try {
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(FileViewer, {
          kind: 'docx',
          src,
          alt: 'reviewed.docx',
          onClose: () => {},
        }),
      ),
    );
    const paragraph = () =>
      [
        ...document.querySelectorAll<HTMLElement>('[data-docx-paragraph-host]'),
      ].find((element) => element.textContent?.startsWith('Reviewed: '));
    await expect
      .poll(() => paragraph()?.textContent, { timeout: 25000 })
      .toBe('Reviewed: added');
    await expect
      .poll(
        () => document.querySelector('[data-docx-initial-layout-overlay]'),
        {
          timeout: 25000,
        },
      )
      .toBeNull();
    await userEvent.click(paragraph()!);
    await userEvent.keyboard('typed{Backspace}{Enter}');
    expect(paragraph()?.textContent).toBe('Reviewed: added');
    expect(document.body.textContent).not.toContain('type');
    expect(
      document.querySelector('[contenteditable="true"], textarea'),
    ).toBeNull();
  } finally {
    root.unmount();
    webdriver.mockRestore();
    client.clear();
    URL.revokeObjectURL(src);
    host.remove();
  }
}, 60000);
