import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  getWorkspaceEditAuthority,
  type WorkspaceEditSnapshot,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { useRendererStatus } from '@/features/editor/core/hooks/useRendererStatus';
import {
  getCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
} from '@/features/editor/core/engine/currentCanvasEngine';
import {
  getCanvasVisibleRect,
  useCanvasViewportSizeStore,
} from '@/features/editor/core/stores/canvasViewportSize';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { getClientHost, type RendererHost } from '@/platform';
import {
  E2E_SCENARIO_ENTRIES,
  INITIAL_E2E_SCENARIO,
  parseE2EViewportPrecondition,
  type E2ESessionStorageMode,
} from './scenarioCatalog';
import { resetCoordinator } from './reset';
import {
  parseE2EExternalClipboardPayload,
  stageE2EExternalClipboardPayload,
} from './externalClipboardTransport';
import {
  parseE2EAutocompleteCompletion,
  stageE2EAutocompleteCompletion,
} from './autocompleteTransport';
import { installE2EPerfProbe } from './perf/perfProbe';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

const READY_LABELS = {
  wasm: 'Canvas renderer: WASM',
  native: 'Canvas renderer: Metal',
} as const satisfies Record<RendererHost['kind'], string>;

function scenarioControlLabel(
  scenarioId: string,
  sessionStorage: E2ESessionStorageMode,
): string {
  return sessionStorage === 'preserve'
    ? `Prepare E2E scenario preserving session storage: ${scenarioId}`
    : `Prepare E2E scenario: ${scenarioId}`;
}

const LOCAL_EDIT_STATUS: WorkspaceEditSnapshot = {
  status: 'edit',
  authorizationVersion: 'local-fixture',
};
const subscribeLocal = () => () => {};
const getLocalEditStatus = () => LOCAL_EDIT_STATUS;

type ScenarioId = (typeof E2E_SCENARIO_ENTRIES)[number]['id'];
type ScenarioSessionStorage = 'clear' | 'preserve';

function ScenarioControls(props: {
  disabled: boolean;
  onRequest(
    scenarioId: ScenarioId,
    sessionStorage: ScenarioSessionStorage,
  ): void;
}) {
  return E2E_SCENARIO_ENTRIES.flatMap((scenario) =>
    (['clear', 'preserve'] as const).map((sessionStorage) => (
      <button
        key={`${scenario.id}:${sessionStorage}`}
        type='button'
        aria-label={scenarioControlLabel(scenario.id, sessionStorage)}
        disabled={props.disabled}
        className='size-1 shrink-0 border-0 p-0'
        onClick={() => props.onRequest(scenario.id, sessionStorage)}
      />
    )),
  );
}

export function E2EBridge() {
  const document = useOptionalWorkspaceDoc();
  const authority = document ? getWorkspaceEditAuthority(document) : undefined;
  const editStatus = useSyncExternalStore(
    authority?.subscribe ?? subscribeLocal,
    authority?.getSnapshot ?? getLocalEditStatus,
    authority?.getSnapshot ?? getLocalEditStatus,
  );
  const agent = useOptionalAgentSessionService();
  useEffect(() => installE2EPerfProbe(getCurrentDoc, agent), [agent]);
  const viewportInputRef = useRef<HTMLInputElement>(null);
  const clipboardInputRef = useRef<HTMLInputElement>(null);
  const completionInputRef = useRef<HTMLInputElement>(null);
  const rendererStatus = useRendererStatus();
  const resetStatus = useSyncExternalStore(
    resetCoordinator.subscribe,
    resetCoordinator.getSnapshot,
  );
  const engine = useSyncExternalStore(
    subscribeCurrentCanvasEngine,
    getCurrentCanvasEngine,
  );
  const viewportState = useSyncExternalStore(
    useCanvasViewportSizeStore.subscribe,
    useCanvasViewportSizeStore.getState,
  );
  const editing = useSyncExternalStore(
    useEditingStore.subscribe,
    useEditingStore.getState,
  );
  const canvasVisibleRect = getCanvasVisibleRect({
    getState: () => viewportState,
  });
  const rendererLabel =
    rendererStatus.kind === 'ready'
      ? READY_LABELS[getClientHost().renderer.kind]
      : rendererStatus.kind === 'fatal'
        ? 'Canvas renderer: Unavailable'
        : 'Canvas renderer: Loading';
  const reportedResetStatus =
    resetStatus.state === 'idle'
      ? { ...resetStatus, engineId: engine?.id ?? null }
      : resetStatus;
  const requestScenario = (
    scenarioId: ScenarioId,
    sessionStorage: ScenarioSessionStorage,
  ) => {
    const viewportInput = viewportInputRef.current;
    if (!viewportInput) {
      throw new Error('E2E viewport precondition is not mounted');
    }
    const viewport = parseE2EViewportPrecondition(viewportInput.value);
    viewportInput.value = JSON.stringify(INITIAL_E2E_SCENARIO.viewport);
    void resetCoordinator
      .request({ scenarioId, viewport, sessionStorage })
      .catch(() => {
        // The typed status value is the single failure transport.
      });
  };

  return (
    <>
      <output aria-label={rendererLabel} className='sr-only' />
      <div
        aria-label='E2E scenario controls'
        className='fixed bottom-0 right-0 z-[2147483647] flex opacity-[0.01]'
      >
        <input
          ref={viewportInputRef}
          type='text'
          aria-label='E2E viewport precondition'
          className='size-1 shrink-0'
          defaultValue={JSON.stringify(INITIAL_E2E_SCENARIO.viewport)}
        />
        <button
          type='button'
          aria-label='Focus E2E viewport precondition'
          className='size-1 shrink-0 border-0 p-0'
          onClick={() => viewportInputRef.current?.focus()}
        />
        <input
          ref={clipboardInputRef}
          type='text'
          aria-label='E2E external clipboard payload'
          className='size-1 shrink-0'
          defaultValue={JSON.stringify({ plainText: '', html: '' })}
        />
        <button
          type='button'
          aria-label='Focus E2E external clipboard payload'
          className='size-1 shrink-0 border-0 p-0'
          onClick={() => clipboardInputRef.current?.focus()}
        />
        <button
          type='button'
          aria-label='Stage E2E external clipboard payload'
          className='size-1 shrink-0 border-0 p-0'
          onClick={() => {
            const clipboardInput = clipboardInputRef.current;
            if (!clipboardInput) {
              throw new Error('E2E external clipboard payload is not mounted');
            }
            stageE2EExternalClipboardPayload(
              parseE2EExternalClipboardPayload(clipboardInput.value),
            );
          }}
        />
        <input
          ref={completionInputRef}
          type='text'
          aria-label='E2E autocomplete completion'
          className='size-1 shrink-0'
          defaultValue={JSON.stringify({ text: '' })}
        />
        <button
          type='button'
          aria-label='Stage E2E autocomplete completion'
          className='size-1 shrink-0 border-0 p-0'
          onClick={() => {
            const completionInput = completionInputRef.current;
            if (!completionInput) {
              throw new Error('E2E autocomplete completion is not mounted');
            }
            stageE2EAutocompleteCompletion(
              parseE2EAutocompleteCompletion(completionInput.value),
            );
          }}
        />
        <ScenarioControls
          disabled={editStatus.status !== 'edit'}
          onRequest={requestScenario}
        />
      </div>
      <input
        type='text'
        readOnly
        aria-label='E2E reset status'
        value={JSON.stringify(reportedResetStatus)}
        className='sr-only'
      />
      <input
        type='text'
        readOnly
        aria-label='E2E canvas visible rect'
        value={JSON.stringify(canvasVisibleRect)}
        className='sr-only'
      />
      <input
        type='text'
        readOnly
        aria-label='E2E text editing state'
        value={JSON.stringify({
          nodeId: editing.nodeId,
          cursorPos: editing.cursorPos,
          selectionStart: editing.selectionStart,
          selectionEnd: editing.selectionEnd,
        })}
        className='sr-only'
      />
    </>
  );
}
