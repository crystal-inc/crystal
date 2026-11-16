import { expect, it } from 'vitest';
import { HtmlExportLimitError } from '@repo/engine/html-export';
import { createHtmlExportResources } from '@/features/html-export/createHtmlExportResources';
import { programFillKey } from '@/features/html-export/programFillKey';

const STILL = 'data:image/png;base64,iVBORw0KGgo=';

it('answers a program fill with its drawn still and charges it once', () => {
  const resources = createHtmlExportResources(null, {
    programFills: new Map([[programFillKey('node', 1), STILL]]),
    maxResourceBytes: STILL.length,
  });
  expect(resources.programFill?.('node', 1)).toBe(STILL);
  // Asked again (another occurrence), it costs nothing more.
  expect(resources.programFill?.('node', 1)).toBe(STILL);
  expect(resources.programFill?.('node', 0)).toBeNull();
});

it('refuses stills past the resource budget', () => {
  const resources = createHtmlExportResources(null, {
    programFills: new Map([[programFillKey('node', 0), STILL]]),
    maxResourceBytes: STILL.length - 1,
  });
  expect(() => resources.programFill?.('node', 0)).toThrow(
    HtmlExportLimitError,
  );
});
