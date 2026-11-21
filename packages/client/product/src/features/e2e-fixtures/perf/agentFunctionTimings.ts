export interface FunctionTiming {
  calls: number;
  completed: number;
  inclusiveMs: number;
  selfMs: number | null;
  maxMs: number;
  async: boolean;
}

type Stop = () => void;
type InstrumentedWindow = typeof globalThis & {
  __crystalTimeFunction?: (name: string, async: boolean) => Stop;
};

/** Aggregate at the call site. Retain no arguments, documents, or per-call history. */
export function recordAgentFunctions() {
  const target = globalThis as InstrumentedWindow;
  const rows: Record<string, FunctionTiming> = Object.create(null);
  let active = true;
  let parent: { children: number } | undefined;
  target.__crystalTimeFunction = (name, async) => {
    const row = (rows[name] ??= {
      calls: 0,
      completed: 0,
      inclusiveMs: 0,
      selfMs: async ? null : 0,
      maxMs: 0,
      async,
    });
    row.calls++;
    const caller = parent;
    const frame = { children: 0 };
    if (!async) parent = frame;
    const start = performance.now();
    return () => {
      if (!active) return;
      row.completed++;
      const elapsed = performance.now() - start;
      row.inclusiveMs += elapsed;
      row.maxMs = Math.max(row.maxMs, elapsed);
      if (!async) {
        row.selfMs! += Math.max(0, elapsed - frame.children);
        if (caller) caller.children += elapsed;
        parent = caller;
      }
    };
  };
  return () => {
    active = false;
    delete target.__crystalTimeFunction;
    return rows;
  };
}
