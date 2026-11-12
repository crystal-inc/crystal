import {
  type LocalAgentCompileProgramsResult,
  type LocalAgentEditorRequest,
} from '@repo/api-contracts/local-ai/helper';
import { boundProgramCompileMessage } from '@repo/paint';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { createScenePrograms } from '@repo/renderer/render-core/channels/scenePrograms';
import { LocalAgentEditorRequestError } from '@/platform';

type CompileProgramsRequest = Extract<
  LocalAgentEditorRequest,
  { op: 'compile-programs' }
>;

export interface CompileLocalProgramsDeps {
  /** The host's compile check (`ClientHost.detachedRenderer.compilePrograms`), if it has one. */
  readonly compile: SceneRasterizerHostFactoryV1['compilePrograms'];
  readonly signal: AbortSignal;
}

/**
 * Compiles the on-device agent's program definitions with this editor's own
 * render-core, in a core of their own that draws nothing (never the canvas),
 * and answers each refusal with render-core's message. A check that cannot run
 * is `unavailable`: the agent then refuses the edit rather than applying it.
 */
export async function compileLocalPrograms(
  request: CompileProgramsRequest,
  deps: CompileLocalProgramsDeps,
): Promise<LocalAgentCompileProgramsResult> {
  if (!deps.compile)
    throw new LocalAgentEditorRequestError(
      'unavailable',
      'this editor cannot compile programs',
    );
  const programs = createScenePrograms(request.programs);
  try {
    const refused = await deps.compile(programs.registrations, deps.signal);
    return {
      op: 'compile-programs',
      failures: refused.map(({ programId, reason }) => ({
        programId,
        message: boundProgramCompileMessage(reason),
      })),
    };
  } catch (error) {
    if (deps.signal.aborted) throw error;
    throw new LocalAgentEditorRequestError(
      'unavailable',
      `programs could not be compiled: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    programs.dispose();
  }
}
