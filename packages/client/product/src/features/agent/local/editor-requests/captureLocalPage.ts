import {
  LOCAL_AGENT_CAPTURE_LIMITS,
  LocalAgentCaptureResultSchema,
  type LocalAgentCaptureResult,
  type LocalAgentEditorRequest,
} from '@repo/api-contracts/local-ai/helper';
import {
  fromWorkspace,
  print,
  type CrystalDocument,
} from '@repo/crystal-format';
import { WorkspaceDoc } from '@repo/workspace';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { convertCapturedPageInBackground } from '@/features/web-import/background/convertCapturedPageInBackground';
import {
  LocalAgentEditorRequestError,
  normalizeBrowserUrl,
  type BrowserHost,
} from '@/platform';

/** Reference images keep geometry but never carry their source bytes into an agent edit. */
function withoutImageSources(document: CrystalDocument): CrystalDocument {
  const nodes = new Map(document.nodes);
  for (const [id, node] of nodes) {
    if (!('src' in node.attrs)) continue;
    const { src: _src, ...attrs } = node.attrs;
    nodes.set(id, { ...node, attrs });
  }
  return { ...document, nodes };
}

/**
 * Captures and converts only in a disposable document, with no access to the active workspace.
 * The capture is checked and converted in the background; the document is filled in slices.
 */
export async function captureLocalPage(
  request: Extract<LocalAgentEditorRequest, { op: 'capture-page' }>,
  deps: {
    browser: BrowserHost;
    signal: AbortSignal;
  },
): Promise<LocalAgentCaptureResult> {
  const { signal } = deps;
  signal.throwIfAborted();
  let url: string;
  try {
    url = normalizeBrowserUrl(request.url);
  } catch {
    throw new LocalAgentEditorRequestError(
      'capture-refused',
      'Use an HTTP or HTTPS URL without credentials.',
    );
  }
  if (!deps.browser.capturePage)
    throw new LocalAgentEditorRequestError(
      'unavailable',
      'Native page capture is unavailable.',
    );
  try {
    const captured = await deps.browser.capturePage({
      url,
      viewport: { width: 1440, height: 900, pixelRatio: 1 },
      screenshot: { maxHeightPx: 4096 },
      signal,
    });
    signal.throwIfAborted();
    if (!captured.ok) {
      const code =
        captured.error === 'busy'
          ? 'capture-busy'
          : captured.error === 'capture-timeout'
            ? 'capture-timeout'
            : 'capture-failed';
      throw new LocalAgentEditorRequestError(code, captured.message);
    }
    if (!captured.screenshot)
      throw new LocalAgentEditorRequestError(
        'capture-failed',
        'Native capture returned no diagnostic image.',
      );
    const converted = await convertCapturedPageInBackground(
      {
        source: {
          kind: 'device-capture',
          layerTree: captured.layerTree,
          warnings: captured.warnings,
        },
      },
      { slices: MAIN_THREAD_WRITE_SLICES, signal },
    );
    signal.throwIfAborted();
    if (!converted.ok)
      throw new LocalAgentEditorRequestError(
        'capture-failed',
        'The page could not be captured.',
      );
    const { ir } = converted;
    const ephemeralWorkspace = await WorkspaceDoc.createEphemeral({
      workspaceId: 'local-agent-page-capture',
    });
    try {
      signal.throwIfAborted();
      await finalizeSourceImport(ephemeralWorkspace, ir, {
        label: 'Captured page',
        slices: MAIN_THREAD_WRITE_SLICES,
      });
      signal.throwIfAborted();
      const crystal = print(
        withoutImageSources(fromWorkspace(ephemeralWorkspace)),
      );
      const warnings = [
        ...converted.warnings.map((warning) => warning.code ?? warning.message),
        ...ir.warnings.map((warning) => warning.feature),
      ]
        .slice(0, LOCAL_AGENT_CAPTURE_LIMITS.warnings)
        .map((warning) =>
          warning.slice(0, LOCAL_AGENT_CAPTURE_LIMITS.warningChars),
        );
      const checked = LocalAgentCaptureResultSchema.safeParse({
        op: 'capture-page',
        crystal,
        screenshot: captured.screenshot,
        warnings,
      });
      if (!checked.success)
        throw new LocalAgentEditorRequestError(
          'too-large',
          'Captured reference exceeds local response limits.',
        );
      return checked.data;
    } finally {
      await ephemeralWorkspace.destroy();
    }
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof LocalAgentEditorRequestError) throw error;
    throw new LocalAgentEditorRequestError(
      'capture-failed',
      'The page could not be captured.',
    );
  }
}
