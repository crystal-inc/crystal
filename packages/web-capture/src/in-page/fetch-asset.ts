/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/** Fallback for assets not loaded yet and blob URLs; runs in the captured page's own browser. */
export async function fetchAssetInPage({
  url,
  cap,
  timeout,
}: {
  url: string;
  cap: number;
  timeout: number;
}): Promise<string | null> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeout),
    });
    if (
      !response.ok ||
      !response.body ||
      Number(response.headers.get('content-length')) > cap
    )
      return null;
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > cap) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const blob = new Blob(chunks as BlobPart[], {
      type: response.headers.get('content-type') ?? '',
    });
    return await new Promise<string | null>((resolve) => {
      const file = new FileReader();
      file.onloadend = () =>
        resolve(typeof file.result === 'string' ? file.result : null);
      file.onerror = () => resolve(null);
      file.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}
