import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { devStack } from '../../../scripts/dev-stack.ts';
import {
  createNativeDevHtml,
  waitForNativeDevServer,
} from '../scripts/dev/devFrontend';

describe('signed native development frontend', () => {
  it.each([0, 1, 19])(
    'uses slot %i Vite modules and React refresh without changing the document base',
    (slot) => {
      const { nativeOrigin } = devStack(slot);
      const source = readFileSync(
        new URL('../index.html', import.meta.url),
        'utf8',
      );
      const html = createNativeDevHtml(source, nativeOrigin);
      expect(html).toContain('href="https://fonts.googleapis.com"');
      expect(html).toContain('<div id="root"></div>');
      expect(html).not.toContain('<base');
      expect(html).not.toContain('src="/src/main.tsx"');
      const refresh = html.indexOf(`${nativeOrigin}/@react-refresh`);
      const client = html.indexOf(`${nativeOrigin}/@vite/client`);
      const main = html.indexOf(`${nativeOrigin}/src/main.tsx`);
      expect(refresh).toBeGreaterThan(0);
      expect(client).toBeGreaterThan(refresh);
      expect(main).toBeGreaterThan(client);
    },
  );

  it('fails before installing an app with a missing frontend entry', () => {
    expect(() => createNativeDevHtml('<html><body></body></html>')).toThrow(
      'Native index.html is missing its main.tsx module entry',
    );
  });

  it.each([0, 1, 19])(
    'waits for slot %i native Vite frontend before the app is opened',
    async (slot) => {
      const { nativeOrigin } = devStack(slot);
      const fetchRequest = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(
            '<script src="/@vite/client"></script><script src="/src/main.tsx"></script>',
          ),
        );
      await expect(
        waitForNativeDevServer(fetchRequest, 10, nativeOrigin),
      ).resolves.toBeUndefined();
      expect(fetchRequest).toHaveBeenCalledWith(nativeOrigin, {
        signal: expect.any(AbortSignal),
      });
    },
  );

  it.each([
    new Response('other application'),
    new Response('/@vite/client /src/main.tsx', { status: 503 }),
  ])('rejects a non-ready or unrelated frontend', async (response) => {
    const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(response);
    await expect(waitForNativeDevServer(fetchRequest, 1)).rejects.toThrow(
      'Native Vite frontend is not ready',
    );
  });

  it('reports an unavailable server without installing an app', async () => {
    const fetchRequest = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError('connection refused'));
    await expect(waitForNativeDevServer(fetchRequest, 1)).rejects.toThrow(
      'Start from the repository root with pnpm native:dev',
    );
  });
});
