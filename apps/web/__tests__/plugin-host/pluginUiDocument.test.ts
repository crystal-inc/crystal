import { describe, expect, it } from 'vitest';

import {
  PLUGIN_UI_IFRAME_SANDBOX,
  createPluginUiDocument,
} from '@/features/plugin-host/ui/pluginUiDocument';

describe('plugin UI document', () => {
  it('wraps untrusted UI in an inner opaque frame with a host-owned CSP and nonce bridge', () => {
    const document = createPluginUiDocument(
      '<script>parent.postMessage({ pluginMessage: 7 }, "*")</script>',
      'nonce-123',
    );

    expect(PLUGIN_UI_IFRAME_SANDBOX).toBe('allow-scripts');
    expect(document).toContain("default-src 'none'");
    expect(document).toContain("connect-src 'none'");
    expect(document).toContain("form-action 'none'");
    expect(document).toContain('sandbox="allow-scripts"');
    expect(document).toContain('nonce-123');
    expect(document).not.toContain('allow-same-origin');
    expect(document).not.toContain('allow-forms');
    expect(document).not.toContain('allow-popups');
    expect(document).not.toContain('https://');
  });

  it('keeps hostile markup inside the inner srcdoc attribute', () => {
    const document = createPluginUiDocument('<img src=x onerror="</iframe><script>top.x=1</script>">', 'safe');

    expect(document).not.toContain('</iframe><script>top.x=1</script>');
    expect(document).toContain('&lt;/iframe&gt;&lt;script&gt;top.x=1&lt;/script&gt;');
  });
});
