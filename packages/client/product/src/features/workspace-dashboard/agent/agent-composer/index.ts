import { ActionButton } from './components/ActionButton';
import { Actions } from './components/Actions';
import { ContextBar } from './components/ContextBar';
import { ContextSelect } from './components/ContextSelect';
import { Input } from './components/Input';
import { Root } from './components/Root';
import { Surface } from './components/Surface';

export const AgentComposer = {
  Root,
  Surface,
  ContextBar,
  ContextSelect,
  Input,
  Actions,
  ActionButton,
} as const;
