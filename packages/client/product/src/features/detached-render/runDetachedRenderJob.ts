import { renderLookRequest } from '@/features/agent/local/editor-requests/renderLookRequest';
import type {
  DetachedRenderJob,
  DetachedRenderResult,
} from './detachedRenderJob';
import type { DetachedRenderRealm } from './detachedRenderRealm';
import { exportDesign } from './exportDesign';

/**
 * Run one detached render job inside `realm`. The one entry a host worker calls, and the one
 * the editor's thread calls when no worker answers: every kind of job is listed here.
 */
export function runDetachedRenderJob<J extends DetachedRenderJob>(
  job: J,
  realm: DetachedRenderRealm,
): Promise<DetachedRenderResult<J>> {
  return (
    job.op === 'export'
      ? exportDesign(job, realm)
      : renderLookRequest(job, realm)
  ) as Promise<DetachedRenderResult<J>>;
}
