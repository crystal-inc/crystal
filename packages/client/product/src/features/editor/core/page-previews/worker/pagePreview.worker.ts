// The page preview worker: a replica of the open document that fingerprints
// and renders its pages off the editor's thread (see `pagePreviewWorkerRuntime`).
//
// Its import graph is held to the engine, workspace, format and renderer
// packages and render-core — nothing that touches `document` or
// `localStorage` at module scope (`localPagePreviewBaker.test.ts`).
import {
  createPagePreviewWorkerRuntime,
  offscreenWebgl2Available,
} from './pagePreviewWorkerRuntime';
import type {
  PagePreviewWorkerReply,
  PagePreviewWorkerRequest,
} from './pagePreviewProtocol';

interface WorkerScope {
  onmessage: ((event: MessageEvent<PagePreviewWorkerRequest>) => void) | null;
  postMessage(message: PagePreviewWorkerReply, transfer: Transferable[]): void;
  close(): void;
}

const scope = globalThis as unknown as WorkerScope;
const runtime = createPagePreviewWorkerRuntime((message, transfer = []) =>
  scope.postMessage(message, transfer),
);

scope.onmessage = ({ data }) => {
  void runtime.receive(data).then(() => {
    if (data.type === 'dispose') scope.close();
  });
};
// WebKit drops what is posted to a module worker before its module has run, so
// the editor says nothing until it hears this.
scope.postMessage({ type: 'ready', webgl2: offscreenWebgl2Available() }, []);
