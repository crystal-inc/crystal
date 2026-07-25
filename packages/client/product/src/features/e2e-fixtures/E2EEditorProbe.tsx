import { useState } from 'react';
import {
  buildE2EEditorProbeSnapshot,
  type E2EEditorProbeSnapshot,
} from './editorProbe';

interface E2EEditorProbeEnvelope {
  readonly generation: number;
  readonly snapshot: E2EEditorProbeSnapshot;
}

let probeGeneration = 0;

function captureEnvelope(): E2EEditorProbeEnvelope {
  return {
    generation: ++probeGeneration,
    snapshot: buildE2EEditorProbeSnapshot(),
  };
}

export function E2EEditorProbe() {
  const [envelope, setEnvelope] =
    useState<E2EEditorProbeEnvelope>(captureEnvelope);
  const serializedEnvelope = JSON.stringify(envelope);

  return (
    <>
      <button
        type="button"
        aria-label="Refresh E2E editor probe"
        className="fixed bottom-0 left-0 z-[2147483647] size-1 border-0 p-0 opacity-[0.01]"
        onClick={() => {
          setEnvelope(captureEnvelope());
        }}
      />
      <output
        aria-label="E2E editor probe"
        aria-valuetext={serializedEnvelope}
        className="sr-only"
      >
        {serializedEnvelope}
      </output>
    </>
  );
}
