import { createContext, use, type PointerEvent } from 'react';

export interface InputContextValue {
  state: {
    value: number;
    displayValue: string;
    editing: boolean;
    scrubbing: boolean;
    readOnly: boolean;
  };
  actions: {
    onChange: (v: number) => void;
    setEditing: (editing: boolean) => void;
    startScrub: (e: PointerEvent) => void;
    commitEdit: (raw: string) => void;
    cancelEdit: () => void;
  };
  meta: Record<string, never>;
}

export const InputContext = createContext<InputContextValue | null>(null);

export function useInputContext(): InputContextValue {
  const ctx = use(InputContext);
  if (!ctx) throw new Error('Input.* components must be used inside <Input.Provider>');
  return ctx;
}
