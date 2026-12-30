import type { CaptureHost, LoadedStyleSheet } from '../capture-host';
import { listProtectedStyleSheetUrls } from '../in-page/list-protected-style-sheets';
import { extractCssImportUrls } from './css-import-urls';
import { dataUrlBytes } from './data-url-bytes';

/** Most stylesheet bodies one capture fetches, imports included. */
const MAX_STYLESHEETS = 64;

/** `CaptureHost.readStyleSheets` for a host that reads one asset at a time. */
export async function readProtectedStyleSheets(
  evaluate: CaptureHost['evaluate'],
  readLoadedAsset: CaptureHost['readLoadedAsset'],
  maxBytes: number,
): Promise<LoadedStyleSheet[]> {
  // The page reads every stylesheet whose CSSOM it may, imported ones too, so only the
  // sheets whose rules it cannot read, at any import depth, need their bodies fetched.
  const listed = await evaluate(listProtectedStyleSheetUrls, undefined);
  // A fetched body's own imports are invisible to the page (its rules are unreadable), so
  // they are followed here; the page's collector parses each body without its imports.
  const queue = [...listed];
  const visited = new Set(queue);
  const sheets: LoadedStyleSheet[] = [];
  let total = 0;
  for (let at = 0; at < queue.length && at < MAX_STYLESHEETS; at++) {
    const url = queue[at]!;
    const dataUrl = await readLoadedAsset(url, 'Stylesheet');
    if (!dataUrl) continue;
    let bytes: Uint8Array;
    let text: string;
    try {
      bytes = dataUrlBytes(dataUrl);
      text = new TextDecoder().decode(bytes);
    } catch {
      continue; // A malformed body is one missing sheet, not a failed capture.
    }
    // Like the server: a sheet past the budget is skipped, and smaller ones still fit.
    if (total + bytes.byteLength > maxBytes) continue;
    total += bytes.byteLength;
    sheets.push({ url, text });
    for (const href of extractCssImportUrls(text, MAX_STYLESHEETS)) {
      try {
        const imported = new URL(href, url).href;
        if (!visited.has(imported)) {
          visited.add(imported);
          queue.push(imported);
        }
      } catch {
        // An unparsable import names nothing to fetch.
      }
    }
  }
  return sheets;
}
