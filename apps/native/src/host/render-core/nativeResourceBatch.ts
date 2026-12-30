import { withHeader } from './nativeFrameCodec';

/** The registration commands one `register_resources` can stand for, by wire kind. */
export const RESOURCE_KINDS = {
  register_font: 0,
  register_asset: 1,
  register_animation_clip: 2,
  register_asset_rgba: 3,
} as const;

export type ResourceCommand = keyof typeof RESOURCE_KINDS;

/** Past this a batch is closed, so a file full of photos never crosses in one body. */
export const MAX_BATCH_BYTES = 16 * 1024 * 1024;

interface Registration {
  readonly command: ResourceCommand;
  readonly body: Uint8Array;
}

/**
 * Registrations waiting in the host's queue next to each other, in order. A file
 * opens with dozens of faces and images before its first frame; one at a time,
 * each waits for the answer to the one before it.
 */
export class NativeResourceBatch {
  private readonly registrations: readonly Registration[];

  constructor(registrations: readonly Registration[]) {
    this.registrations = registrations;
  }

  get byteLength(): number {
    return this.registrations.reduce(
      (bytes, { body }) => bytes + body.byteLength,
      0,
    );
  }

  followedBy(next: NativeResourceBatch): NativeResourceBatch {
    return new NativeResourceBatch([
      ...this.registrations,
      ...next.registrations,
    ]);
  }

  /** The command for the shell: a lone registration keeps its own. */
  request(): { command: string; body: Uint8Array } {
    const [first] = this.registrations;
    if (this.registrations.length === 1) return first!;
    const parts = this.registrations.map(({ command, body }) =>
      withHeader([RESOURCE_KINDS[command], body.byteLength], body),
    );
    const body = new Uint8Array(
      parts.reduce((bytes, part) => bytes + part.byteLength, 0),
    );
    let offset = 0;
    for (const part of parts) {
      body.set(part, offset);
      offset += part.byteLength;
    }
    return { command: 'register_resources', body };
  }
}

/** Names the batch a registration may join; a full one makes room for the next. */
export function createResourceBatchKeys(): (bytes: number) => string {
  let batch = 0;
  let held = 0;
  return (bytes) => {
    if (held > 0 && held + bytes > MAX_BATCH_BYTES) {
      batch += 1;
      held = 0;
    }
    held += bytes;
    return `register_resources:${batch}`;
  };
}
