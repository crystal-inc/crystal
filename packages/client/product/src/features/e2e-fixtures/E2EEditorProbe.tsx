import { useState } from 'react';
import {
  buildE2EEditorProbeSnapshot,
  type E2EEditorProbeSnapshot,
} from './editorProbe';

export function E2EEditorProbe() {
  const [snapshot, setSnapshot] = useState<E2EEditorProbeSnapshot>(() =>
    buildE2EEditorProbeSnapshot(),
  );
  const serializedSnapshot = JSON.stringify(snapshot);

  return (
    <>
      <button
        type="button"
        aria-label="Refresh E2E editor probe"
        className="fixed bottom-0 left-0 z-[2147483647] size-1 border-0 p-0 opacity-[0.01]"
        onClick={() => {
          setSnapshot(buildE2EEditorProbeSnapshot());
        }}
      />
      <output
        aria-label="E2E editor probe"
        aria-valuetext={serializedSnapshot}
        className="sr-only"
      >
        {serializedSnapshot}
      </output>
    </>
  );
}
