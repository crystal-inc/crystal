import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { syncEditorTabChrome } from '../../src/components/editor-tab-sync';

describe('the embedded editor tab contour', () => {
  it.each([
    { mode: 'agent', frameLeft: 420, frameWidth: 780, tabLeft: 618.6328125 },
    {
      mode: 'autocomplete',
      frameLeft: 0,
      frameWidth: 1200,
      tabLeft: 287.6328125,
    },
  ])(
    'aligns the $mode contour with Page 1, including after a header layout change',
    ({ mode, frameLeft, frameWidth, tabLeft }) => {
      const doc = new DOMParser().parseFromString(
        readFileSync(
          join(
            process.cwd(),
            'public',
            mode === 'agent' ? 'editor-agent-embed.html' : 'editor-embed.html',
          ),
          'utf8',
        ),
        'text/html',
      );
      const tab = doc.querySelector<HTMLElement>(
        '[role="tab"][aria-selected="true"]',
      )!;
      const frame = doc.querySelector<HTMLElement>(
        '[data-work-surface-frame]',
      )!;
      const contour = doc.querySelector<HTMLElement>(
        '[data-work-surface-frame-contour="tab"]',
      )!;
      vi.spyOn(frame, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(frameLeft, 42, frameWidth, 758),
      );
      const measure = vi.spyOn(tab, 'getBoundingClientRect');
      for (const left of [tabLeft, tabLeft + 24]) {
        measure.mockReturnValue(new DOMRect(left, 6, 118, 37));
        syncEditorTabChrome(doc);
        const spriteLeft = Number(
          contour.style.transform.match(/translateX\(([-\d.]+)px\)/)?.[1],
        );
        const center =
          frameLeft + spriteLeft + parseFloat(contour.style.width) / 2;
        expect(Math.abs(center - (left + 59))).toBeLessThanOrEqual(0.25);
        const band = doc.querySelector<HTMLElement>(
          '[data-work-surface-frame-contour="band-right"]',
        )!;
        expect(band.style.transform).toBe(
          `translateX(${spriteLeft + 190}px) scaleX(${frameWidth - 42 - spriteLeft - 190})`,
        );
        const seam = doc.querySelector<HTMLElement>(
          '[data-work-surface-frame-top-seam-side="right"]',
        )!;
        expect(parseFloat(seam.style.left)).toBe(left - frameLeft + 130);
      }
    },
  );
});
