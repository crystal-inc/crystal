import type { VariableType, AnyVariableValue, PrimitiveVariableValue, CompositeVariableValue } from '@repo/engine/variables';
import { TEXT_CASE_OPTIONS, TEXT_DECORATION_OPTIONS } from '../../shared/constants';
import {
  ColorValueInput,
  TextValueInput,
  BooleanValueInput,
  SelectValueInput,
  TypographyValueInput,
  BoxShadowValueInput,
  BorderValueInput,
} from './value-inputs';

interface Props {
  type: VariableType;
  value: AnyVariableValue;
  onChange: (value: AnyVariableValue) => void;
  /** Path of the variable being edited — excluded from autocomplete to prevent self-reference. */
  editingPath?: string;
}

export function ValueInputSwitch({ type, value, onChange, editingPath }: Props) {
  switch (type) {
    case 'typography':
      return (
        <TypographyValueInput
          value={value as CompositeVariableValue<'typography'>}
          onChange={onChange as (v: CompositeVariableValue<'typography'>) => void}
        />
      );
    case 'boxShadow':
      return (
        <BoxShadowValueInput
          value={value as CompositeVariableValue<'boxShadow'>}
          onChange={onChange as (v: CompositeVariableValue<'boxShadow'>) => void}
        />
      );
    case 'border':
      return (
        <BorderValueInput
          value={value as CompositeVariableValue<'border'>}
          onChange={onChange as (v: CompositeVariableValue<'border'>) => void}
        />
      );

    case 'color':
      return (
        <ColorValueInput
          value={value as PrimitiveVariableValue<'color'>}
          onChange={onChange as (v: PrimitiveVariableValue<'color'>) => void}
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
    case 'paragraphIndent':
    case 'number':
    case 'opacity':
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
          value={value as PrimitiveVariableValue<'boolean'>}
          onChange={onChange as (v: PrimitiveVariableValue<'boolean'>) => void}
        />
      );

    case 'textCase':
      return <SelectValueInput value={value} onChange={onChange} options={TEXT_CASE_OPTIONS} />;

    case 'textDecoration':
      return <SelectValueInput value={value} onChange={onChange} options={TEXT_DECORATION_OPTIONS} />;

    default:
      return null;
  }
}
