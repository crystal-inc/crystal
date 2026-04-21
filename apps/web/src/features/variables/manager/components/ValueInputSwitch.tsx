import type { VariableType, TypedValue } from '@repo/engine/variables';
import { TEXT_CASE_OPTIONS, TEXT_DECORATION_OPTIONS } from '../../shared/constants';
import {
  ColorValueInput,
  TextValueInput,
  BooleanValueInput,
  SelectValueInput,
  TypographyValueInput,
  BoxShadowValueInput,
  BorderValueInput,
  GradientValueInput,
  CompositionValueInput,
  CubicBezierInput,
  TransitionValueInput,
} from './value-inputs';

interface Props {
  type: VariableType;
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
  /** Path of the variable being edited — excluded from autocomplete to prevent self-reference. */
  editingPath?: string;
}

export function ValueInputSwitch({ type, value, onChange, editingPath }: Props) {
  switch (type) {
    case 'typography':
      return <TypographyValueInput value={value} onChange={onChange} />;
    case 'boxShadow':
      return <BoxShadowValueInput value={value} onChange={onChange} />;
    case 'border':
      return <BorderValueInput value={value} onChange={onChange} />;
    case 'gradient':
      return <GradientValueInput value={value} onChange={onChange} />;
    case 'composition':
      return <CompositionValueInput value={value} onChange={onChange} />;

    case 'color':
      return (
        <ColorValueInput
          value={value as TypedValue<'color'>}
          onChange={onChange as (v: TypedValue<'color'>) => void}
        />
      );

    case 'dimension':
    case 'sizing':
    case 'spacing':
    case 'borderRadius':
    case 'borderWidth':
    case 'fontSize':
    case 'lineHeight':
    case 'letterSpacing':
    case 'paragraphSpacing':
    case 'number':
    case 'opacity':
    case 'duration':
    case 'fontWeight':
      return <TextValueInput value={value} onChange={onChange} variableType={type} excludePath={editingPath} numeric />;

    case 'string':
    case 'fontFamily':
    case 'asset':
    case 'other':
      return <TextValueInput value={value} onChange={onChange} variableType={type} excludePath={editingPath} />;

    case 'boolean':
      return (
        <BooleanValueInput
          value={value as TypedValue<'boolean'>}
          onChange={onChange as (v: TypedValue<'boolean'>) => void}
        />
      );

    case 'textCase':
      return <SelectValueInput value={value} onChange={onChange} options={TEXT_CASE_OPTIONS} />;

    case 'textDecoration':
      return <SelectValueInput value={value} onChange={onChange} options={TEXT_DECORATION_OPTIONS} />;

    case 'cubicBezier':
      return <CubicBezierInput value={value} onChange={onChange} />;

    case 'transition':
      return (
        <TransitionValueInput
          value={value as TypedValue<'transition'>}
          onChange={onChange as (v: TypedValue<'transition'>) => void}
          excludePath={editingPath}
        />
      );

    default:
      return null;
  }
}

