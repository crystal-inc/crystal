/** Shared by the emitter and injected local resource readers. */
export class HtmlExportLimitError extends Error {
  readonly limit: 'bytes' | 'scene';
  constructor(limit: 'bytes' | 'scene') {
    super(
      `HTML export exceeded its ${limit === 'bytes' ? 'resource byte' : 'scene'} limit`,
    );
    this.limit = limit;
  }
}
