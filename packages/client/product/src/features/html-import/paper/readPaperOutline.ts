import type { ApiClient } from '@/shared/api/client';
import { askPaper } from './askPaper';

export type PaperApi = ApiClient['designConnections']['paper'];
export type PaperFile = Awaited<ReturnType<PaperApi['open']>>;
export type PaperFrame = NonNullable<
  PaperFile['pages'][number]['frames']
>[number];

export interface PaperPageFrames {
  readonly frames: readonly PaperFrame[];
  /** Layers Paper counts on the page and does not name. */
  readonly unlisted: number;
}

/** What a file has in it, before any of its frames is read. */
export interface PaperOutline {
  readonly file: PaperFile;
  /** By the page's id. */
  readonly pages: ReadonlyMap<string, PaperPageFrames>;
}

/** Costs one call to Paper, and one or two for each further page. */
export async function readPaperOutline(
  id: string,
  api: PaperApi,
  signal: AbortSignal,
): Promise<PaperOutline> {
  const file = await askPaper(() => api.open({ file: id }, { signal }), signal);
  const pages = await Promise.all(
    file.pages.map(async (page): Promise<[string, PaperPageFrames]> => [
      page.id,
      page.frames
        ? { frames: page.frames, unlisted: 0 }
        : await askPaper(
            () => api.page({ id: file.id, pageId: page.id }, { signal }),
            signal,
          ),
    ]),
  );
  return { file, pages: new Map(pages) };
}
