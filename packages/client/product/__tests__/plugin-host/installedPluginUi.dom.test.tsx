import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import {
  PLUGIN_CATALOG_VERSION,
  parsePluginPackage,
  sha256Hex,
  type InstalledPluginArtifact,
} from '@crystal/plugin-runtime';
import { prepareInstalledPluginUi } from '@/features/plugin-host/ui/installedPluginUi';

async function artifact(uiHtml: string): Promise<InstalledPluginArtifact> {
  const zip = new JSZip();
  zip.file(
    '/manifest.json',
    JSON.stringify({
      manifestVersion: 1,
      id: 'plugin.ui-test',
      name: 'UI test',
      version: '1.0.0',
      dialect: 'universal',
      main: { path: 'main.js' },
      ui: { path: 'ui/index.html' },
      permissions: ['ui'],
    }),
  );
  zip.file('main.js', 'export default null;');
  zip.file('ui/index.html', uiHtml);
  zip.file('ui/app.js', 'globalThis.pluginUiLoaded = true;');
  zip.file('ui/style.css', '.logo{background-image:url("./logo.png")}');
  zip.file('ui/logo.png', Uint8Array.of(1, 2, 3));
  const packageBytes = await zip.generateAsync({ type: 'uint8array' });
  const parsed = await parsePluginPackage(packageBytes);
  if (!parsed.ok) throw new Error(`invalid test package: ${parsed.error.kind}`);
  return {
    catalogVersion: PLUGIN_CATALOG_VERSION,
    pluginId: parsed.artifact.manifest.id,
    version: parsed.artifact.manifest.version,
    digest: await sha256Hex(packageBytes),
    manifest: parsed.artifact.manifest,
    packageBytes,
    provenance: { kind: 'local-file', fileName: 'ui.crystal-plugin' },
    trust: { status: 'Unverified' },
  };
}

describe('prepareInstalledPluginUi', () => {
  it('rewrites installed HTML, script, stylesheet, and nested CSS assets to lifecycle-owned blob URLs', async () => {
    const created: Blob[] = [];
    const revoked: string[] = [];
    const prepared = await prepareInstalledPluginUi(
      await artifact(`
        <link rel="stylesheet" href="./style.css">
        <img class="logo" src="./logo.png">
        <script src="./app.js"></script>
      `),
      {
        createObjectUrl: (blob) => {
          created.push(blob);
          return `blob:installed-${created.length}`;
        },
        revokeObjectUrl: (url) => revoked.push(url),
      },
    );

    expect(prepared.html).toContain('href="blob:installed-2"');
    expect(prepared.html).toContain('src="blob:installed-1"');
    expect(prepared.html).toContain('src="blob:installed-3"');
    expect(prepared.html).not.toContain('./logo.png');
    expect(await created[1]!.text()).toContain('url(blob:installed-1)');

    prepared.revoke();
    prepared.revoke();
    expect(revoked).toEqual([
      'blob:installed-1',
      'blob:installed-2',
      'blob:installed-3',
    ]);
  });

  it('rejects remote, navigable, base, and unsupported responsive asset sources', async () => {
    for (const html of [
      '<img src="https://tracker.example/pixel">',
      '<a href="https://exfil.example">leave</a>',
      '<base href="https://exfil.example/">',
      '<img srcset="./logo.png 1x">',
    ]) {
      await expect(
        prepareInstalledPluginUi(await artifact(html)),
      ).rejects.toMatchObject({
        kind: 'UnsafePluginUi',
      });
    }
  });

  it('rejects nested browsing contexts, active embedded content, and document redirects', async () => {
    for (const html of [
      '<iframe srcdoc="<script>top.location=\'https://exfil.example\'</script>"></iframe>',
      '<object data="./logo.png"></object>',
      '<embed src="./logo.png">',
      '<meta http-equiv="refresh" content="0;url=https://exfil.example">',
    ]) {
      await expect(
        prepareInstalledPluginUi(await artifact(html)),
      ).rejects.toMatchObject({
        kind: 'UnsafePluginUi',
      });
    }
  });

  it('rejects CSS imports and syntax preserved as unparsed raw content', async () => {
    for (const html of [
      '<style>@import "./style.css"</style>',
      '<style>.secret { color: red; broken-token }</style>',
      '<style>@font-face { font-family: hidden; src: local("Arial") }</style>',
    ]) {
      await expect(
        prepareInstalledPluginUi(await artifact(html)),
      ).rejects.toMatchObject({
        kind: 'UnsafePluginUi',
      });
    }
  });

  it('revokes partially created URLs when preparation fails', async () => {
    const revokeObjectUrl = vi.fn();
    await expect(
      prepareInstalledPluginUi(
        await artifact('<img src="./logo.png"><img src="./missing.png">'),
        {
          createObjectUrl: () => 'blob:created',
          revokeObjectUrl,
        },
      ),
    ).rejects.toMatchObject({ kind: 'PluginUiAssetMissing' });
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:created');
  });
});
