import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CodeOpenError,
  codeOpenAvailable,
  openCodeProject,
  parseSummary,
} from '@/features/code-open/codeOpenService';

const summary = {
  name: 'shop',
  technology: 'next',
  screens: 12,
  found: 14,
  opened: 13,
  left: 1,
  layers: 4200,
  seconds: 31,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('code project service client', () => {
  it('reads the summary the service sends with the document', () => {
    expect(parseSummary(encodeURIComponent(JSON.stringify(summary)))).toEqual(
      summary,
    );
  });

  it('keeps the document usable when the summary is missing or malformed', () => {
    expect(parseSummary(null)).toMatchObject({
      name: 'Code project',
      screens: 0,
    });
    expect(parseSummary('%7Bnot json')).toMatchObject({ name: 'Code project' });
    expect(
      parseSummary(encodeURIComponent(JSON.stringify({ screens: -4 }))).screens,
    ).toBe(0);
  });

  it('answers null when the person closed the folder dialog', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ cancelled: true })),
    );
    expect(await openCodeProject()).toBeNull();
  });

  it('shows the service’s own reason when a project cannot be opened', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { message: "The project's packages are not installed." },
          { status: 422 },
        ),
      ),
    );
    await expect(openCodeProject()).rejects.toMatchObject({
      userMessage: "The project's packages are not installed.",
    });
  });

  it('says the service is not running when it cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Load failed');
      }),
    );
    await expect(openCodeProject()).rejects.toBeInstanceOf(CodeOpenError);
    expect(await codeOpenAvailable()).toBe(false);
  });

  it('returns the document as a .crystal file named after the project', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new Uint8Array([80, 75, 3, 4]), {
            headers: {
              'content-type': 'application/zip',
              'x-code-open': encodeURIComponent(JSON.stringify(summary)),
            },
          }),
      ),
    );
    const opened = await openCodeProject();
    expect(opened?.file.name).toBe('shop.crystal');
    expect(opened?.file.size).toBe(4);
    expect(opened?.summary.screens).toBe(12);
  });
});
