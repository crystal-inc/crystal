import { notify } from '@repo/ui-kit/feedback/notify';
import { isTauri } from '@/shared/host/isTauri';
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
 *
 * NEVER rejects, on EITHER host: consumers call it as `void saveFile(...)` / an
 * unguarded `await`, so any failure — a browser DOM op, a native permission / IO /
 * plugin fault — is caught here (logged + a toast) rather than escaping as an
 * unhandled rejection AND a silent no-file save. The single `try` covers both
 * branches so the guarantee is universal, not native-only.
 */
export async function saveFile(
  data: Blob | Uint8Array | string,
  filename: string,
  mimeType = 'application/octet-stream',
): Promise<'saved' | 'cancelled' | 'failed'> {
  try {
    if (!isTauri()) {
      downloadBlob(data, filename, mimeType);
      return 'saved';
    }

    const [{ save }, { writeFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);

    const path = await save({ defaultPath: filename });
    if (!path) return 'cancelled';

    const bytes =
      typeof data === 'string'
        ? new TextEncoder().encode(data)
        : data instanceof Blob
          ? new Uint8Array(await data.arrayBuffer())
          : data;
    await writeFile(path, bytes);
    return 'saved';
  } catch (err) {
    // Report + log (so a real wiring bug stays visible in the console) instead of
    // throwing — see the "NEVER rejects" contract above.
    console.error('saveFile: save failed', err);
    notify(`Couldn't save ${filename}`, { error: true });
    return 'failed';
  }
}
