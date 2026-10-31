import type { LocalAgentEditorError } from '@repo/api-contracts/local-ai/helper';

/**
 * A refusal an editor-request handler (`LocalAgentHost.handleEditorRequests`) throws to answer
 * the helper with a specific code; the host posts `code` and the message as the detail. Any
 * other error a handler throws is answered `failed`.
 */
export class LocalAgentEditorRequestError extends Error {
  readonly code: LocalAgentEditorError['code'];

  constructor(code: LocalAgentEditorError['code'], detail: string) {
    super(detail);
    this.name = 'LocalAgentEditorRequestError';
    this.code = code;
  }
}
