import type {
  BaseNode,
  CreateNodeInit,
  CreationPropertiesFor,
  NodeType,
  createNode,
} from '@repo/engine/nodes';
import { snapshotCreationPropertiesForType } from '@repo/engine/nodes';

type CreationPropertiesReader = <Type extends NodeType>(
  type: Type,
) => CreationPropertiesFor<Type>;

export type CreationPropertySessionFor<Type extends NodeType> = {
  [SessionType in Type]: {
    readonly type: SessionType;
    readonly properties: CreationPropertiesFor<SessionType>;
    createNode(init: CreateNodeInit): BaseNode;
  };
}[Type];

export type CreationPropertySession = CreationPropertySessionFor<NodeType>;

export function createCreationPropertySession<Type extends NodeType>(
  type: Type,
  properties: CreationPropertiesFor<Type>,
  createNodeFromDefinition: typeof createNode,
): CreationPropertySessionFor<Type> {
  const snapshot = snapshotCreationPropertiesForType(type, properties);
  return {
    type,
    properties: snapshot,
    createNode: (init) =>
      createNodeFromDefinition(type, init, {
        creationProperties: snapshot,
      }),
  };
}

export function captureCreationPropertySession<Type extends NodeType>(
  type: Type,
  readCreationProperties: CreationPropertiesReader,
  createNodeFromDefinition: typeof createNode,
): CreationPropertySessionFor<Type> {
  return createCreationPropertySession(
    type,
    readCreationProperties(type),
    createNodeFromDefinition,
  );
}
