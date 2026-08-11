import { NODE_FIELD_SCHEMA, NODE_PROPERTY_SCHEMA } from './schema';
import { canNodeTypeCarryComponent } from '../typeConfig/accessors';
import type {
  CollectionItemFieldTarget,
  ComponentFieldTarget,
  EditCapability,
  EditDecision,
  EditTargetContext,
  PropertyTarget,
  ResolveEditDecisionInput,
  TextDocumentDefinition,
  PropertySchemaDefinition,
} from './types';

type RuntimeFieldDefinition = PropertySchemaDefinition;

function componentFieldDefinition(
  target: ComponentFieldTarget,
): PropertySchemaDefinition {
  const component = NODE_PROPERTY_SCHEMA[target.component];
  const [field, nestedField] = target.path as readonly [string, string?];
  const definition = Reflect.get(
    component.fields,
    field,
  ) as RuntimeFieldDefinition;

  if (nestedField === undefined) {
    return definition as PropertySchemaDefinition;
  }
  if (definition.kind === 'nested') {
    return Reflect.get(
      definition.fields,
      nestedField,
    ) as PropertySchemaDefinition;
  }
  if (definition.kind === 'dynamic-record') return definition;
  throw new Error(
    `Property path ${String(target.component)}.${field}.${nestedField} is not nested`,
  );
}

function collectionItemDefinition(
  target: CollectionItemFieldTarget,
): PropertySchemaDefinition {
  const component = NODE_PROPERTY_SCHEMA[target.component];
  const definitions = Object.values(component.fields) as RuntimeFieldDefinition[];
  const collection = definitions.find(
    (definition) => definition.kind === 'stable-collection',
  );
  if (!collection || collection.kind !== 'stable-collection') {
    throw new Error(`${target.component} has no stable collection`);
  }
  const definition = Reflect.get(
    collection.itemFields,
    target.field,
  ) as PropertySchemaDefinition;
  if ('subField' in target) {
    if (definition.kind !== 'nested') {
      throw new Error(
        `${target.component}.${String(target.field)} is not nested`,
      );
    }
    return Reflect.get(
      definition.fields,
      target.subField,
    ) as PropertySchemaDefinition;
  }
  return definition;
}

export function getPropertyDefinition(
  target: PropertyTarget,
): PropertySchemaDefinition {
  switch (target.kind) {
    case 'node-field':
      return NODE_FIELD_SCHEMA[target.field];
    case 'component-field':
      return componentFieldDefinition(target);
    case 'collection-item-field':
      return collectionItemDefinition(target);
    case 'text-field':
      return NODE_PROPERTY_SCHEMA.text.fields.doc as TextDocumentDefinition;
  }
}

export const INSTANCE_LAYER_CAPABILITIES = [
  'rename',
  'style',
  'content',
  'clip-content',
  'component-property',
  'component-swap',
] as const satisfies readonly EditCapability[];

const INSTANCE_LAYER_CAPABILITY_SET: ReadonlySet<EditCapability> = new Set(
  INSTANCE_LAYER_CAPABILITIES,
);

function propertyComponent(
  property: PropertyTarget,
): keyof EditTargetContext['node']['components'] | null {
  switch (property.kind) {
    case 'node-field':
      return null;
    case 'component-field':
    case 'collection-item-field':
      return property.component;
    case 'text-field':
      return 'text';
  }
}

function isSupported(
  property: PropertyTarget,
  context: EditTargetContext,
  definition: PropertySchemaDefinition,
): boolean {
  if (definition.kind === 'internal' || definition.kind === 'nested') {
    return false;
  }

  const component = propertyComponent(property);
  if (component === null) return true;
  return (
    canNodeTypeCarryComponent(context.node.type, component) &&
    context.node.components[component] !== undefined
  );
}

function resolveOneTargetDecision(
  property: PropertyTarget,
  context: EditTargetContext,
): EditDecision {
  const definition = getPropertyDefinition(property);
  if (!isSupported(property, context, definition)) {
    return { enabled: false, reason: 'unsupported' };
  }
  if (context.readOnly) return { enabled: false, reason: 'read-only' };
  const isLockProperty =
    property.kind === 'component-field' &&
    property.component === 'appearance' &&
    property.path.length === 1 &&
    property.path[0] === 'locked';
  if (context.node.components.appearance.locked && !isLockProperty) {
    return { enabled: false, reason: 'locked' };
  }
  if (
    context.target.kind === 'instance-layer' &&
    !definition.capabilities.every((capability) =>
      INSTANCE_LAYER_CAPABILITY_SET.has(capability),
    )
  ) {
    return { enabled: false, reason: 'restricted-by-instance' };
  }
  return { enabled: true };
}

export function resolveEditDecision({
  property,
  targets,
}: ResolveEditDecisionInput): EditDecision {
  if (targets.length === 0) return { enabled: false, reason: 'unsupported' };

  const decisions = targets.map((target) =>
    resolveOneTargetDecision(property, target),
  );
  if (decisions.every((decision) => decision.enabled)) {
    return { enabled: true };
  }

  const reasons = new Set(
    decisions.map((decision) =>
      decision.enabled ? 'enabled' : decision.reason,
    ),
  );
  if (targets.length > 1 && reasons.size > 1) {
    return { enabled: false, reason: 'mixed-selection' };
  }
  const first = decisions[0];
  return first?.enabled === false
    ? first
    : { enabled: false, reason: 'mixed-selection' };
}
