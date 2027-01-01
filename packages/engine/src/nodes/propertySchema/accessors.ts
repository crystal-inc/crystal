import {
  preserveTextFillInheritance,
  reconcileTextFillSources,
  setScopedTextFillSource,
} from '../../tokens/binding/textFillSources';
import { NODE_FIELD_SCHEMA, NODE_PROPERTY_SCHEMA } from './schema';
import { canonicalJsonStringify, cloneCanonicalJson } from '@repo/shared';
import {
  canNodeTypeCarryComponent,
  getParentingConfigByType,
} from '../typeConfig/accessors';
import { collectionItemIndexByIdentity } from '../../scene/collectionItemIdentity';
import type { ListKind } from '../text/markOps';
import { editDetachedTextBody, textBodyRevision } from '../text/textBody';
import {
  cloneTextDocFragment,
  createStandaloneTextFragment,
  textFragmentToPmJson,
  type TextDocJson,
} from '../text/textDocFragment';
import { resolveTextRange, textRangeIdentity } from '../text/textRange';
import type * as Y from 'yjs';
import { type Fill, type Paint, type RGBA } from '@repo/paint';
import {
  clearTextFillOverrides,
  identifyTextFills,
  mapTextRangeFills,
  replaceTextRangeFills,
  readTextFillRuns,
} from '../text/textFills';
import type {
  BaseNode,
  NodeComponents,
  TextComponent,
  ValueSource,
} from '../types';
import type { SerializedPropertyValue } from '../../scene/componentIdentity';
import {
  bindingTargetKey,
  propertyTargetToBindingTarget,
} from '../../tokens/binding/targets';
import type {
  CollectionItemFieldTarget,
  ComponentFieldTarget,
  EditCapability,
  EditDecision,
  EditTargetContext,
  PropertyAvailability,
  PropertyTarget,
  PropertyValue,
  ResolveEditDecisionInput,
  TextDocumentDefinition,
  PropertySchemaDefinition,
} from './types';

type RuntimeFieldDefinition = PropertySchemaDefinition;

const VIRTUAL_COMPONENT_LEAF_PATHS = new Set([
  'children:flexLayout.direction',
  'children:flexLayout.sizing.horizontal',
  'children:flexLayout.sizing.vertical',
  'children:flexLayout.alignment.horizontal',
  'children:flexLayout.alignment.vertical',
  'children:flexLayout.distribution.mode',
  'children:flexLayout.distribution.gap',
  'children:flexLayout.wrap',
  'children:flexLayout.counterAxis.mode',
  'children:flexLayout.counterAxis.gap',
  'children:flexLayout.stacking',
  'children:flexLayout.padding.top',
  'children:flexLayout.padding.right',
  'children:flexLayout.padding.bottom',
  'children:flexLayout.padding.left',
  'children:flexLayout.strokesIncludedInLayout',
  'layoutChild:sizing.horizontal',
  'layoutChild:sizing.vertical',
  'layoutChild:bounds.horizontal.min',
  'layoutChild:bounds.horizontal.max',
  'layoutChild:bounds.vertical.min',
  'layoutChild:bounds.vertical.max',
]);

/** Canonical parents that may be omitted while their virtual leaves remain editable. */
const VIRTUAL_COMPONENT_PARENT_DEFAULTS = new Map<string, object>([
  ['children:flexLayout.counterAxis', { mode: 'auto' }],
]);

/** Construct an exact canonical component-field address without widening it. */
export function componentFieldTarget<
  Component extends ComponentFieldTarget['component'],
  Path extends Extract<ComponentFieldTarget, { component: Component }>['path'],
>(component: Component, path: Path) {
  return { kind: 'component-field', component, path } as const;
}

function componentFieldDefinition(
  target: ComponentFieldTarget,
): PropertySchemaDefinition {
  const component = NODE_PROPERTY_SCHEMA[target.component];
  const [field, ...rest] = target.path as readonly string[];
  let definition = Reflect.get(
    component.fields,
    field!,
  ) as RuntimeFieldDefinition;
  for (const nestedField of rest) {
    if (definition.kind === 'nested') {
      definition = Reflect.get(
        definition.fields,
        nestedField,
      ) as RuntimeFieldDefinition;
      continue;
    }
    if (definition.kind === 'dynamic-record') return definition;
    // Current Flex aggregate fields expose a closed set of typed virtual leaf
    // addresses while retaining one current component value in scene storage.
    if (definition.kind === 'property') {
      const key = `${String(target.component)}:${target.path.join('.')}`;
      if (VIRTUAL_COMPONENT_LEAF_PATHS.has(key)) return definition;
    }
    throw new Error(
      `Property path ${String(target.component)}.${target.path.join('.')} is not nested`,
    );
  }
  return definition as PropertySchemaDefinition;
}

function collectionItemDefinition(
  target: CollectionItemFieldTarget,
): PropertySchemaDefinition {
  const component = NODE_PROPERTY_SCHEMA[target.component];
  const definitions = Object.values(
    component.fields,
  ) as RuntimeFieldDefinition[];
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
      return target.field === 'fills'
        ? NODE_PROPERTY_SCHEMA.fills.fields.fills
        : (NODE_PROPERTY_SCHEMA.text.fields.doc as TextDocumentDefinition);
  }
}

/** Canonical, collision-safe serialized identity of a property address. */
function propertyTargetBaseKey(property: PropertyTarget): string {
  switch (property.kind) {
    case 'node-field':
      return JSON.stringify([property.kind, property.field]);
    case 'component-field':
      return JSON.stringify([
        property.kind,
        property.component,
        [...property.path],
      ]);
    case 'collection-item-field':
      return JSON.stringify(
        'stopId' in property
          ? [
              property.kind,
              property.component,
              property.itemId,
              'paint-stop',
              property.stopId,
            ]
          : 'subField' in property
            ? [
                property.kind,
                property.component,
                property.itemId,
                property.field,
                property.subField,
              ]
            : [
                property.kind,
                property.component,
                property.itemId,
                property.field,
              ],
      );
    case 'text-field':
      return JSON.stringify([
        property.kind,
        property.field,
        ...(property.field === 'fills' && property.range !== undefined
          ? [textRangeIdentity(property.range)]
          : []),
      ]);
  }
}

export function propertyTargetKey(property: PropertyTarget): string {
  const base = propertyTargetBaseKey(property);
  return property.kind === 'collection-item-field' &&
    property.component === 'fills' &&
    property.range !== undefined
    ? JSON.stringify([JSON.parse(base), textRangeIdentity(property.range)])
    : base;
}

function propertyIsBindable(property: PropertyTarget): boolean {
  return propertyTargetToBindingTarget(property) !== null;
}

/** Clone only the current public source contract, dropping stale metadata. */
export function cloneValueSource(valueSource: ValueSource): ValueSource {
  return cloneCanonicalJson({
    source: valueSource.source,
    ...(valueSource.subField === undefined
      ? {}
      : { subField: valueSource.subField }),
    ...(valueSource.modifier === undefined
      ? {}
      : { modifier: valueSource.modifier }),
  });
}

/**
 * Capture a detached, JSON-safe current value through the canonical schema.
 * This is the single persistence boundary for optional value-source ownership.
 */
export function serializePropertyOverrideValue<Property extends PropertyTarget>(
  property: Property,
  value: PropertyValue<Property>,
  valueSource?: ValueSource,
): SerializedPropertyValue<Property> {
  const definition = getPropertyDefinition(property);
  if (
    definition.kind === 'internal' ||
    definition.kind === 'structural' ||
    definition.kind === 'nested'
  ) {
    throw new Error('Property is not an overrideable value');
  }
  if (valueSource !== undefined && !propertyIsBindable(property)) {
    throw new Error('Property is not bindable');
  }
  if (value === undefined) {
    if (valueSource !== undefined) {
      throw new Error('An absent property cannot carry a value source');
    }
    return { kind: 'absent' } as SerializedPropertyValue<Property>;
  }
  return cloneCanonicalJson({
    kind: 'value',
    value,
    ...(valueSource === undefined
      ? {}
      : { valueSource: cloneValueSource(valueSource) }),
  }) as SerializedPropertyValue<Property>;
}

/** Semantic equality, independent of object key insertion order. */
export function propertyOverrideValuesEqual<Property extends PropertyTarget>(
  property: Property,
  left: SerializedPropertyValue<Property>,
  right: SerializedPropertyValue<Property>,
): boolean {
  getPropertyDefinition(property);
  return canonicalJsonStringify(left) === canonicalJsonStringify(right);
}

function cloneComponentValue(value: object): object {
  if ('doc' in value) {
    // The body is not one of these fields: the view reads the source's own, as
    // a layer without overrides does, so the text is measured once for both.
    return { ...value };
  }
  return cloneCanonicalJson(value);
}

function writeRecordField(
  record: object,
  field: PropertyKey,
  value: SerializedPropertyValue,
): void {
  if (value.kind === 'absent') Reflect.deleteProperty(record, field);
  else Reflect.set(record, field, cloneCanonicalJson(value.value));
}

function materializeComponentField(
  node: BaseNode,
  property: ComponentFieldTarget,
  value: SerializedPropertyValue,
): BaseNode {
  const current =
    node.components[property.component] ??
    NODE_PROPERTY_SCHEMA[property.component].create?.();
  if (current === undefined) return node;
  const path = property.path as readonly string[];
  const [field] = path;
  const component = cloneComponentValue(current) as Record<
    PropertyKey,
    unknown
  >;
  if (path.length === 1) {
    if (property.component === 'text' && field === 'doc') {
      throw new Error('Text documents use canonical text-field overrides');
    }
    writeRecordField(component, field!, value);
  } else {
    let cursor = component;
    for (const [index, segment] of path.slice(0, -1).entries()) {
      const child = Reflect.get(cursor, segment);
      const parentDefault = VIRTUAL_COMPONENT_PARENT_DEFAULTS.get(
        `${property.component}:${path.slice(0, index + 1).join('.')}`,
      );
      if (
        (child === undefined || child === null || typeof child !== 'object') &&
        (value.kind === 'absent' || parentDefault === undefined)
      ) {
        return node;
      }
      const clone = cloneCanonicalJson(
        child === undefined || child === null || typeof child !== 'object'
          ? parentDefault!
          : (child as object),
      ) as Record<PropertyKey, unknown>;
      Reflect.set(cursor, segment, clone);
      cursor = clone;
    }
    writeRecordField(cursor, path.at(-1)!, value);
  }
  return {
    ...node,
    components: { ...node.components, [property.component]: component },
  } as BaseNode;
}

function materializeCollectionItemField(
  node: BaseNode,
  property: CollectionItemFieldTarget,
  value: SerializedPropertyValue,
  reference?: Y.XmlFragment,
): BaseNode {
  if (
    property.component === 'fills' &&
    property.range !== undefined &&
    node.components.text !== undefined
  ) {
    const text = node.components.text;
    const doc = cloneTextDocFragment(text.doc);
    mapTextRangeFills(
      doc,
      node.components.fills?.fills ?? [],
      property.range,
      (fills) => {
        const patched = materializeCollectionItemField(
          {
            ...node,
            components: { ...node.components, fills: { fills: [...fills] } },
          },
          { ...property, range: undefined },
          value,
        );
        return patched.components.fills?.fills ?? [];
      },
      reference ?? text.doc,
    );
    return {
      ...node,
      components: { ...node.components, text: { ...text, doc } },
    };
  }
  const current = node.components[property.component];
  if (current === undefined) return node;
  const component = cloneCanonicalJson(current) as unknown as Record<
    string,
    readonly Record<string, unknown>[]
  >;
  const items = component[property.component];
  if (!Array.isArray(items)) return node;
  const index = collectionItemIndexByIdentity(
    items as readonly { readonly referenceId?: string }[],
    property.itemId,
    undefined,
  );
  if (index === -1) return node;
  const nextItems = [...items];
  const item = cloneCanonicalJson(items[index]!);
  item.referenceId ??= property.itemId;
  if ('stopId' in property) {
    if (value.kind !== 'value') return node;
    const paint = item.paint as Paint;
    if (
      paint.type === 'solid' ||
      paint.type === 'image' ||
      paint.type === 'program'
    )
      return node;
    Reflect.set(item, 'paint', {
      ...paint,
      stops: paint.stops.map((stop) =>
        stop.id === property.stopId
          ? { ...stop, color: value.value as RGBA }
          : stop,
      ),
    });
  } else if ('subField' in property) {
    const nestedCurrent = item[property.field];
    if (nestedCurrent === undefined || nestedCurrent === null) return node;
    const nested = cloneCanonicalJson(nestedCurrent as object);
    writeRecordField(nested, property.subField, value);
    Reflect.set(item, property.field, nested);
  } else {
    writeRecordField(item, property.field, value);
  }
  nextItems[index] = item;
  component[property.component] = nextItems;
  return {
    ...node,
    components: { ...node.components, [property.component]: component },
  } as BaseNode;
}

/**
 * Materialized text views, per SOURCE text value, per applied override.
 *
 * Owner: the source `TextComponent` value, held weakly; `SceneGraph` builds
 * a new value whenever anything in its document changes, so an entry can
 * never describe a document other than the one it was built from, and it is
 * released with its source. Validity: materialization is a pure function of
 * (source value, body revision, field, serialized value), so the key is
 * exact; the body revision also covers an in-place edit of the source body
 * read before the graph rebuilt the source value. Capacity:
 * {@link MAX_MATERIALIZED_TEXT_PER_SOURCE} per source, least recently used out
 * first: one label shows hundreds of texts in a design system, and every one
 * is read on each pass over the page.
 *
 * Returning the SAME value for the same inputs is what lets a consumer that
 * memoizes by identity (above all text measurement, whose unchanged-value
 * reuse needs no flatten or encode) recognise an instance occurrence it has
 * already measured, instead of seeing a freshly cloned document on every
 * resolve. The views are read-only, like every detached effective node.
 */
const materializedTextBySource = new WeakMap<
  TextComponent,
  {
    revision: number;
    doc: TextDocJson;
    source: string;
    values: Map<string, TextComponent>;
  }
>();
const MAX_MATERIALIZED_TEXT_PER_SOURCE = 8_192;

// A rebuilt body is the same when both the source document and the edit match.
// One key per detached body, valid only until a writer changes it.
const materializedBodies = new WeakMap<
  Y.XmlFragment,
  {
    readonly revision: number;
    readonly source: string;
    readonly edit: string;
  }
>();

export function textBodyKey(doc: Y.XmlFragment) {
  const revision = textBodyRevision(doc);
  const body = materializedBodies.get(doc);
  return body?.revision === revision ? body : revision;
}

export function sameTextBodyKey(
  left: ReturnType<typeof textBodyKey>,
  right: ReturnType<typeof textBodyKey>,
): boolean {
  return (
    left === right ||
    (typeof left !== 'number' &&
      typeof right !== 'number' &&
      left.edit === right.edit &&
      left.source === right.source)
  );
}

function materializeTextField(
  node: BaseNode,
  property: Extract<PropertyTarget, { readonly kind: 'text-field' }>,
  value: SerializedPropertyValue,
  reference?: Y.XmlFragment,
): BaseNode {
  const text = node.components.text;
  if (text === undefined || value.kind === 'absent') return node;
  const revision = textBodyRevision(text.doc);
  let bySource = materializedTextBySource.get(text);
  if (bySource?.revision !== revision) {
    const doc = textFragmentToPmJson(text.doc);
    bySource = {
      revision,
      doc,
      source: JSON.stringify(doc),
      values: new Map(),
    };
    materializedTextBySource.set(text, bySource);
  }
  const { values } = bySource;
  const range =
    property.field === 'fills' && property.range !== undefined
      ? resolveTextRange(reference ?? text.doc, property.range)
      : undefined;
  const key = canonicalJsonStringify([
    propertyTargetKey(property),
    range ?? null,
    value,
  ]);
  let materialized = values.get(key);
  if (materialized === undefined) {
    materialized = materializeTextValue(
      text,
      bySource.doc,
      property,
      value,
      reference,
    );
    materializedBodies.set(materialized.doc, {
      revision: textBodyRevision(materialized.doc),
      source: bySource.source,
      edit: key,
    });
    if (values.size >= MAX_MATERIALIZED_TEXT_PER_SOURCE)
      values.delete(values.keys().next().value!);
  } else values.delete(key);
  values.set(key, materialized);
  return {
    ...node,
    components: {
      ...node.components,
      text: materialized,
      ...(property.field === 'fills' && property.range === undefined
        ? { fills: { fills: identifyTextFills(value.value as Fill[]) } }
        : {}),
    },
  };
}

function materializeTextValue(
  text: TextComponent,
  source: TextDocJson,
  property: Extract<PropertyTarget, { readonly kind: 'text-field' }>,
  value: Extract<SerializedPropertyValue, { readonly kind: 'value' }>,
  reference?: Y.XmlFragment,
): TextComponent {
  const doc = createStandaloneTextFragment(source);
  editDetachedTextBody(doc, (body) => {
    if (property.field === 'fills') {
      if (property.range === undefined) clearTextFillOverrides(doc);
      else
        replaceTextRangeFills(
          doc,
          value.value as Fill[],
          property.range,
          reference ?? text.doc,
        );
    } else if (property.field === 'content') {
      body.materializeTextOverride(value.value as string);
    } else if (
      property.field === 'paragraphSpacing' ||
      property.field === 'paragraphIndent' ||
      property.field === 'textAlign'
    ) {
      body.applyParagraphAttr(property.field, value.value);
    } else if (property.field === 'listStyle') {
      body.applyListKind(value.value as ListKind);
    } else {
      body.applyMark(property.field, value.value);
    }
  });
  return { ...text, doc };
}

/** Apply one current override to a detached effective node view. */
export function materializePropertyOverrideOnNode(
  node: BaseNode,
  property: PropertyTarget,
  value: SerializedPropertyValue,
  textRangeReference?: Y.XmlFragment,
): BaseNode {
  getPropertyDefinition(property);
  let materialized = (() => {
    switch (property.kind) {
      case 'node-field':
        return value.kind === 'value'
          ? { ...node, name: value.value as string }
          : node;
      case 'component-field':
        return materializeComponentField(node, property, value);
      case 'collection-item-field':
        return materializeCollectionItemField(
          node,
          property,
          value,
          textRangeReference,
        );
      case 'text-field':
        return materializeTextField(node, property, value, textRangeReference);
    }
  })();
  if (
    property.kind === 'text-field' &&
    property.field === 'fills' &&
    property.range === undefined
  )
    materialized = preserveTextFillInheritance(node, materialized);
  const binding = propertyTargetToBindingTarget(property);
  const isTextFills =
    property.kind === 'text-field' && property.field === 'fills';
  const rangedFill =
    property.kind === 'collection-item-field' &&
    property.component === 'fills' &&
    property.range !== undefined;
  const reference = textRangeReference ?? node.components.text?.doc;
  const edited =
    (isTextFills || rangedFill) &&
    property.range !== undefined &&
    reference !== undefined
      ? resolveTextRange(reference, property.range)
      : undefined;
  let sources =
    (isTextFills || rangedFill) && reference !== undefined
      ? reconcileTextFillSources(
          node,
          materialized,
          edited,
          reference,
          isTextFills,
        )
      : { ...(materialized.components.valueSources?.sources ?? {}) };
  if (binding !== null) {
    const source =
      value.kind === 'value' && value.valueSource !== undefined
        ? cloneCanonicalJson(value.valueSource)
        : undefined;
    if (
      binding.kind === 'fill' &&
      binding.range !== undefined &&
      reference !== undefined
    )
      sources = setScopedTextFillSource(sources, binding, source, reference);
    else {
      const key = bindingTargetKey(binding);
      if (source === undefined) delete sources[key];
      else sources[key] = source;
    }
  }
  const components = { ...materialized.components };
  if (Object.keys(sources).length > 0) components.valueSources = { sources };
  else delete components.valueSources;
  return { ...materialized, components };
}

/** Apply one authored property value to a detached effective node view. */
export function materializePropertyValueOnNode<Property extends PropertyTarget>(
  node: BaseNode,
  property: Property,
  value: PropertyValue<Property>,
): BaseNode {
  return materializePropertyOverrideOnNode(
    node,
    property,
    cloneCanonicalJson({ kind: 'value', value }) as SerializedPropertyValue,
  );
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

const INSTANCE_LAYOUT_SCALAR_PATHS = new Set([
  'flexLayout.distribution.gap',
  'flexLayout.counterAxis.gap',
  'flexLayout.padding.top',
  'flexLayout.padding.right',
  'flexLayout.padding.bottom',
  'flexLayout.padding.left',
]);

/** Layout leaves that belong to one component occurrence, not its definition. */
export function isInstanceLayoutScalarOverrideProperty(
  property: PropertyTarget,
): boolean {
  return (
    property.kind === 'component-field' &&
    property.component === 'children' &&
    INSTANCE_LAYOUT_SCALAR_PATHS.has(property.path.join('.'))
  );
}

/** Source-owned children fields cannot be changed on a concrete instance root. */
export function isSourceOwnedInstanceLayoutProperty(
  property: PropertyTarget,
): boolean {
  return (
    property.kind === 'component-field' &&
    property.component === 'children' &&
    !isInstanceLayoutScalarOverrideProperty(property)
  );
}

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
  if (
    definition.capabilities.includes('clip-content') &&
    !getParentingConfigByType(context.node.type).clipsContent
  )
    return false;

  const component = propertyComponent(property);
  if (component === null) return true;
  if (property.kind === 'collection-item-field') {
    if (
      property.component === 'fills' &&
      property.range !== undefined &&
      context.node.components.text === undefined
    )
      return false;
    const items =
      property.component === 'fills' &&
      property.range !== undefined &&
      context.node.components.text !== undefined
        ? readTextFillRuns(
            context.node.components.text.doc,
            context.node.components.fills?.fills ?? [],
            property.range,
            context.textRangeReference,
          ).flatMap((run) => [...run.fills])
        : nodeCollectionItems(context.node, property.component);
    if ('stopId' in property) {
      const index = collectionItemIndexByIdentity(
        items,
        property.itemId,
        undefined,
      );
      const item = index < 0 ? undefined : items[index];
      const paint = item && 'paint' in item ? (item.paint as Paint) : undefined;
      return (
        paint !== undefined &&
        paint.type !== 'solid' &&
        paint.type !== 'image' &&
        paint.type !== 'program' &&
        paint.stops.some((stop) => stop.id === property.stopId)
      );
    }
    // Resolve exactly as the WRITE will. A collection item's `referenceId` is a
    // lazy handle: it is stamped by the first edit that needs to name the item,
    // so a fill nobody has edited yet carries none. Asking for an exact id here
    // rejected every such item (which is to say, every freshly created shape)
    // for wanting the handle that this very edit would have given it.
    const itemIndex = collectionItemIndexByIdentity(
      items,
      property.itemId,
      undefined,
    );
    if (itemIndex < 0) return false;
    // A program effect carries no built-in effect fields; only its identity and
    // visibility are editable through the property schema.
    const item = items[itemIndex];
    if (
      property.component === 'effects' &&
      (item as { type?: unknown } | undefined)?.type === 'program'
    )
      return property.field === 'visible' || property.field === 'referenceId';
    return true;
  }
  return (
    canNodeTypeCarryComponent(context.node.type, component) &&
    (context.node.components[component] !== undefined ||
      NODE_PROPERTY_SCHEMA[component].create !== undefined)
  );
}

function nodeCollectionItems(
  node: BaseNode,
  component: CollectionItemFieldTarget['component'],
): readonly { readonly referenceId?: string }[] {
  const value = node.components[component] as
    Record<string, unknown> | undefined;
  const items = value?.[component];
  return Array.isArray(items)
    ? (items as readonly { readonly referenceId?: string }[])
    : [];
}

/**
 * Shared write permission for properties and selection commands: a read-only
 * document refuses every edit. A lock does not: it protects a layer on the
 * CANVAS only (`isLockedOnCanvas` in `@repo/engine/scene`), and an edit made
 * through the properties or Layers panel, or by an agent, is deliberate.
 */
export function resolveTargetEditDecision(
  context: Pick<EditTargetContext, 'readOnly'>,
): EditDecision {
  if (context.readOnly) return { enabled: false, reason: 'read-only' };
  return { enabled: true };
}

function resolveOneTargetDecision(
  property: PropertyTarget,
  context: EditTargetContext,
  definition: PropertySchemaDefinition,
): EditDecision {
  if (!isSupported(property, context, definition)) {
    return { enabled: false, reason: 'unsupported' };
  }
  const permission = resolveTargetEditDecision(context);
  if (!permission.enabled) return permission;
  if (
    context.node.components.instance !== undefined &&
    context.target.kind === 'node' &&
    isSourceOwnedInstanceLayoutProperty(property)
  ) {
    return { enabled: false, reason: 'restricted-by-instance' };
  }
  if (
    context.target.kind === 'instance-layer' &&
    !isInstanceLayoutScalarOverrideProperty(property) &&
    !definition.capabilities.every((capability) =>
      INSTANCE_LAYER_CAPABILITY_SET.has(capability),
    )
  ) {
    return { enabled: false, reason: 'restricted-by-instance' };
  }
  return { enabled: true };
}

/** One selection traversal for support and editability; no per-target arrays. */
export function resolvePropertyAvailability(
  input: ResolveEditDecisionInput,
): PropertyAvailability {
  return evaluatePropertySelection(input, true);
}

// Finite schema catalogue. Components with a default are supported even when
// omitted; only the remaining presence bits can distinguish edit policies.
const POLICY_PRESENCE_COMPONENTS = Object.entries(NODE_PROPERTY_SCHEMA)
  .filter(([, schema]) => !('create' in schema && schema.create !== undefined))
  .map(([name]) => name as keyof NodeComponents);

/**
 * Compile one immutable selection's decision inputs for repeated property reads.
 * This is a selection index, not a memo of property values. The scratch map is
 * discarded after construction; representatives live with the input snapshot.
 *
 * Keep the equivalence key beside resolveOneTargetDecision: ordinary addresses
 * depend only on kind/component support, read-only and occurrence policy.
 * An exact collection-item address also depends on individual item identities,
 * so it continues to inspect the complete selection through the same evaluator.
 */
export function preparePropertyAvailability(
  targets: readonly EditTargetContext[],
): (property: PropertyTarget) => PropertyAvailability {
  const classes = new Map<string, EditTargetContext>();
  const componentsByType = new Map<
    BaseNode['type'],
    readonly (keyof NodeComponents)[]
  >();
  for (const context of targets) {
    let components = componentsByType.get(context.node.type);
    if (!components) {
      components = POLICY_PRESENCE_COMPONENTS.filter((component) =>
        canNodeTypeCarryComponent(context.node.type, component),
      );
      componentsByType.set(context.node.type, components);
    }
    let presence = '';
    for (const component of components)
      presence +=
        Reflect.get(context.node.components, component) !== undefined
          ? '1'
          : '0';
    const key = `${context.node.type}|${context.readOnly ? 1 : 0}|${context.target.kind}|${presence}`;
    if (!classes.has(key)) classes.set(key, context);
  }
  const representatives = [...classes.values()];
  return (property) =>
    evaluatePropertySelection(
      {
        property,
        targets:
          property.kind === 'collection-item-field' ? targets : representatives,
      },
      true,
    );
}

export function resolveEditDecision(
  input: ResolveEditDecisionInput,
): EditDecision {
  return evaluatePropertySelection(input, false).decision;
}

function evaluatePropertySelection(
  { property, targets }: ResolveEditDecisionInput,
  includeSupport: boolean,
): PropertyAvailability {
  if (targets.length === 0) {
    return {
      supported: false,
      decision: { enabled: false, reason: 'unsupported' },
    };
  }
  const definition = getPropertyDefinition(property);
  let first: EditDecision | undefined;
  let mixed = false;
  let supported = true;
  for (const target of targets) {
    const next = resolveOneTargetDecision(property, target, definition);
    if (!next.enabled && next.reason === 'unsupported') supported = false;
    if (first === undefined) first = next;
    else if (
      first.enabled !== next.enabled ||
      (!first.enabled && !next.enabled && first.reason !== next.reason)
    )
      mixed = true;
    // Once both answers are final, later targets cannot change the result.
    // Decision-only callers can finish as soon as restriction reasons differ.
    if (mixed && (!includeSupport || !supported)) break;
  }
  return {
    supported,
    decision: mixed ? { enabled: false, reason: 'mixed-selection' } : first!,
  };
}
