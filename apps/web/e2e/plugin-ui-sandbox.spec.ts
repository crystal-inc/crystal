import { expect, test } from '@playwright/test';
import {
  PLUGIN_UI_IFRAME_SANDBOX,
  createPluginUiDocument,
} from '../src/features/plugin-host/ui/pluginUiDocument';

test('plugin UI is opaque and every ambient browser egress channel stays blocked', async ({
  page,
}) => {
  await page.goto('/');

  const egress = new URL('/plugin-ui-egress', page.url()).href;
  const webSocketEgress = new URL('/plugin-ui-egress/websocket', page.url());
  webSocketEgress.protocol =
    webSocketEgress.protocol === 'https:' ? 'wss:' : 'ws:';

  const observedEgress: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(egress)) observedEgress.push(request.url());
  });

  const pluginHtml = `
    <script>
      addEventListener('message', async (event) => {
        if (!event.data || event.data.kind !== 'start-security-probe') return;
        const result = { origin: self.origin, storageDenied: false, topDenied: false };
        try { localStorage.setItem('secret', '1'); } catch { result.storageDenied = true; }
        try { void top.document.body; } catch { result.topDenied = true; }

        void fetch('${egress}/fetch').catch(() => undefined);
        try { const xhr = new XMLHttpRequest(); xhr.open('GET', '${egress}/xhr'); xhr.send(); } catch {}
        try { new WebSocket('${webSocketEgress.href}'); } catch {}
        try { navigator.sendBeacon('${egress}/beacon', 'x'); } catch {}
        try { new Worker('${egress}/worker.js'); } catch {}

        for (const [tag, property, url] of [
          ['img', 'src', '${egress}/image.png'],
          ['audio', 'src', '${egress}/audio.mp3'],
          ['video', 'src', '${egress}/video.mp4'],
          ['iframe', 'src', '${egress}/frame'],
        ]) {
          const element = document.createElement(tag);
          element[property] = url;
          document.body.append(element);
        }
        const stylesheet = document.createElement('link');
        stylesheet.rel = 'stylesheet';
        stylesheet.href = '${egress}/style.css';
        document.head.append(stylesheet);

        await new Promise((resolve) => setTimeout(resolve, 250));
        parent.postMessage({ kind: 'security-probe-result', result }, '*');
      });
    </script>
  `;
  const outerDocument = createPluginUiDocument(
    pluginHtml,
    'browser-security-probe',
  );

  const result = await page.evaluate(
    ({ documentSource, sandbox }) =>
      new Promise<{
        origin: string;
        storageDenied: boolean;
        topDenied: boolean;
      }>((resolve, reject) => {
        const frame = document.createElement('iframe');
        frame.sandbox.value = sandbox;
        frame.srcdoc = documentSource;
        frame.addEventListener(
          'load',
          () => {
            const channel = new MessageChannel();
            const timeout = window.setTimeout(
              () => reject(new Error('plugin UI security probe timed out')),
              5_000,
            );
            channel.port1.onmessage = (event) => {
              if (event.data?.kind === 'crystal-plugin-ui-ready') {
                channel.port1.postMessage({ kind: 'start-security-probe' });
                return;
              }
              if (event.data?.kind === 'security-probe-result') {
                window.clearTimeout(timeout);
                resolve(event.data.result);
              }
            };
            channel.port1.start();
            frame.contentWindow!.postMessage(
              {
                kind: 'crystal-plugin-ui-handshake',
                nonce: 'browser-security-probe',
              },
              '*',
              [channel.port2],
            );
          },
          { once: true },
        );
        document.body.append(frame);
      }),
    { documentSource: outerDocument, sandbox: PLUGIN_UI_IFRAME_SANDBOX },
  );

  expect(result).toEqual({
    origin: 'null',
    storageDenied: true,
    topDenied: true,
  });
  expect(observedEgress).toEqual([]);
});
