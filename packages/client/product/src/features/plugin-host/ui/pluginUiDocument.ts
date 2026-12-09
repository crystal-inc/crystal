export const PLUGIN_UI_IFRAME_SANDBOX = 'allow-scripts' as const;

const OUTER_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "style-src 'unsafe-inline' blob:",
  "frame-src 'self'",
  "child-src 'self'",
  "connect-src 'none'",
  'img-src data: blob:',
  'font-src data: blob:',
  'media-src data: blob:',
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const INNER_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "style-src 'unsafe-inline' blob:",
  'img-src data: blob:',
  'font-src data: blob:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export function createPluginUiDocument(
  pluginHtml: string,
  nonce: string,
): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(nonce))
    throw new Error('invalid plugin UI session nonce');
  const inner = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${INNER_CSP}">${pluginHtml}`;
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${OUTER_CSP}">
  <style>html,body,#plugin-ui{margin:0;width:100%;height:100%;border:0;overflow:hidden}</style>
</head>
<body>
  <iframe id="plugin-ui" title="Plugin content" sandbox="${PLUGIN_UI_IFRAME_SANDBOX}" srcdoc="${escapeAttribute(inner)}"></iframe>
  <script>
    (() => {
      'use strict';
      const expectedNonce = ${JSON.stringify(nonce)};
      const frame = document.getElementById('plugin-ui');
      let channel = null;
      addEventListener('message', (event) => {
        if (event.source === parent) {
          const message = event.data;
          if (channel !== null || event.ports.length !== 1 || !message ||
              message.kind !== 'crystal-plugin-ui-handshake' || message.nonce !== expectedNonce) return;
          channel = event.ports[0];
          channel.onmessage = (next) => frame.contentWindow.postMessage(next.data, '*');
          channel.start();
          channel.postMessage({ kind: 'crystal-plugin-ui-ready', nonce: expectedNonce });
          return;
        }
        if (event.source === frame.contentWindow && channel !== null) channel.postMessage(event.data);
      });
    })();
  </script>
</body>
</html>`;
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
