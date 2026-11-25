/** The messages between the editor and the background task worker. */
export type BackgroundRequest =
  | {
      readonly type: 'run';
      readonly id: number;
      readonly task: string;
      readonly input: unknown;
    }
  /** The caller gave up: abort the run and answer nothing. */
  | { readonly type: 'cancel'; readonly id: number };

export type BackgroundReply =
  /** The worker's module ran. WebKit drops what is posted to a module worker
   *  before then, so the editor posts nothing until it hears this. */
  | { readonly type: 'ready' }
  /** A part of a run's result, ahead of its `done`. */
  | { readonly type: 'part'; readonly id: number; readonly part: unknown }
  | { readonly type: 'done'; readonly id: number; readonly output: unknown }
  | {
      readonly type: 'failed';
      readonly id: number;
      readonly name: string;
      readonly message: string;
    };

/** The slice of `Worker` the runner uses, so tests can stand one in. */
export interface BackgroundWorkerLike {
  postMessage(message: BackgroundRequest, transfer: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<BackgroundReply>) => void) | null;
  onerror: ((event: ErrorEvent | Event) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
}
