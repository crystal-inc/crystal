import { useState } from 'react';
import {
  buildE2EEditorProbeSnapshot,
  type E2EEditorProbeSnapshot,
} from './editorProbe';

interface E2EEditorProbeEnvelope {
  readonly generation: number;
  readonly snapshot: E2EEditorProbeSnapshot;
}

export function E2EEditorProbe() {
  const [envelope, setEnvelope] = useState<E2EEditorProbeEnvelope>(() => ({
    generation: 0,
    snapshot: buildE2EEditorProbeSnapshot(),
  }));
  const serializedEnvelope = JSON.stringify(envelope);

  return (
    <>
      <button
        type="button"
        aria-label="Refresh E2E editor probe"
        className="fixed bottom-0 left-0 z-[2147483647] size-1 border-0 p-0 opacity-[0.01]"
        onClick={() => {
          setEnvelope((previous) => ({
            generation: previous.generation + 1,
            snapshot: buildE2EEditorProbeSnapshot(),
          }));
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
