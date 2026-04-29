import type { VariableType, AnyToken, PrimitiveToken, CompositeToken } from '@repo/engine/variables';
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
  value: AnyToken;
  onChange: (value: AnyToken) => void;
  /** Path of the variable being edited — excluded from autocomplete to prevent self-reference. */
  editingPath?: string;
}

export function ValueInputSwitch({ type, value, onChange, editingPath }: Props) {
  switch (type) {
    case 'typography':
      return (
        <TypographyValueInput
          value={value as CompositeToken<'typography'>}
          onChange={onChange as (v: CompositeToken<'typography'>) => void}
        />
      );
    case 'boxShadow':
      return (
        <BoxShadowValueInput
          value={value as CompositeToken<'boxShadow'>}
          onChange={onChange as (v: CompositeToken<'boxShadow'>) => void}
        />
      );
    case 'border':
      return (
        <BorderValueInput
          value={value as CompositeToken<'border'>}
          onChange={onChange as (v: CompositeToken<'border'>) => void}
        />
      );

    case 'color':
      return (
        <ColorValueInput
          value={value as PrimitiveToken<'color'>}
          onChange={onChange as (v: PrimitiveToken<'color'>) => void}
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
          value={value as PrimitiveToken<'boolean'>}
          onChange={onChange as (v: PrimitiveToken<'boolean'>) => void}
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
