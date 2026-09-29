import { Provider } from './components/Provider';
import { Root } from './components/Root';
import { DragLabel } from './components/DragLabel';
import { Value } from './components/Value';
import { Action } from './components/Action';
import { Suffix } from './components/Suffix';

export const Input = {
  Provider,
  Root,
  DragLabel,
  Value,
  Action,
  Suffix,
} as const;

export { useInputContext } from './context';
export type { DragLabelActivation } from './components/DragLabel';
