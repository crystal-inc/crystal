import { isTauri } from '@/features/editor/core/engine/hosts/isTauri';
import { downloadBlob } from './downloadBlob';

/**
 * Persist in-memory data to a user-chosen file — the one save path both the web
 * and the native (Tauri) shells go through.
 *
 * On the WEB this is the browser `createObjectURL` → `<a download>` → `click()`
 * idiom (see {@link downloadBlob}). Under **Tauri** (macOS/iOS) that anchor
 * download is a silent NO-OP in WKWebView (no WKDownload delegate, `core:default`
 * capability only), so a web-only download would produce bytes but never a file.
 * We instead route through the native **save dialog** + **fs write**.
 *
 * `isTauri()`-gated, and the `@tauri-apps/plugin-*` modules are **dynamically
 * imported** so the plain web bundle never loads (or needs) them. The dialog's
 * `save()` auto-grants the chosen path to the fs scope for this write, so
 * `writeFile` succeeds without a static capability path scope.
 */
export async function saveFile(
  data: Blob | Uint8Array | string,
  filename: string,
  mimeType = 'application/octet-stream',
): Promise<void> {
  if (!isTauri()) {
    downloadBlob(data, filename, mimeType);
    return;
  }

  const [{ save }, { writeFile }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/plugin-fs'),
  ]);

  const path = await save({ defaultPath: filename });
  if (!path) return; // dialog cancelled — nothing to write

  const bytes =
    typeof data === 'string'
      ? new TextEncoder().encode(data)
      : data instanceof Blob
        ? new Uint8Array(await data.arrayBuffer())
        : data;
  await writeFile(path, bytes);
}
