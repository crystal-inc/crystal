import { createContext, use, type PointerEvent, type ReactNode } from 'react';

export interface InputContextValue {
  state: {
    value: number;
    displayValue: string;
    editValue: string;
    hasDisplayOverride: boolean;
    editing: boolean;
    scrubbing: boolean;
    readOnly: boolean;
    mixed: boolean;
  };
  actions: {
    onChange: (v: number) => void;
    setEditing: (editing: boolean) => void;
    startScrub: (e: PointerEvent) => void;
    commitEdit: (raw: string) => void;
    cancelEdit: () => void;
  };
  meta: {
    mixedDetails: ReactNode | null;
  };
}

export const InputContext = createContext<InputContextValue | null>(null);

export function useInputContext(): InputContextValue {
  const ctx = use(InputContext);
  if (!ctx)
    throw new Error('Input.* components must be used inside <Input.Provider>');
  return ctx;
}
