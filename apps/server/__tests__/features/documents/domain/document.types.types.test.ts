import { expectTypeOf } from 'vitest'
import type {
  AgentActionCommand,
  ApplyImportCommand,
  BinaryUpdate,
  CommandResult,
  DeleteNodeCommand,
  DocumentCommand,
  DocumentCommandKind,
  DocumentId,
  DocumentSnapshot,
  DocumentUpdate,
  DocumentVersion,
  InsertNodesCommand,
  MoveNodeCommand,
  SetStyleCommand,
} from '@/features/documents/domain/document.types'
import type { DocumentRuntimePort } from '@/features/documents/domain/ports/document-runtime.port'

// Yjs stays behind the port: binary payloads are opaque bytes, never a Yjs type.
expectTypeOf<BinaryUpdate>().toEqualTypeOf<Uint8Array>()
expectTypeOf<DocumentSnapshot>().toHaveProperty('state').toEqualTypeOf<BinaryUpdate>()
expectTypeOf<DocumentUpdate>().toHaveProperty('update').toEqualTypeOf<BinaryUpdate>()

// The DocumentRuntime port exposes ONLY BinaryUpdate at its boundary (no Yjs types).
expectTypeOf<DocumentRuntimePort['applyUpdate']>().returns.resolves.toEqualTypeOf<
  BinaryUpdate | null
>()
expectTypeOf<DocumentRuntimePort['applyCommand']>().parameters.toEqualTypeOf<[DocumentCommand]>()

// DocumentCommand is a discriminated union on `kind` covering all six variants.
expectTypeOf<DocumentCommandKind>().toEqualTypeOf<
  'insertNodes' | 'moveNode' | 'deleteNode' | 'setStyle' | 'applyImport' | 'agentAction'
>()
expectTypeOf<Extract<DocumentCommand, { kind: 'insertNodes' }>>().toEqualTypeOf<InsertNodesCommand>()
expectTypeOf<Extract<DocumentCommand, { kind: 'moveNode' }>>().toEqualTypeOf<MoveNodeCommand>()
expectTypeOf<Extract<DocumentCommand, { kind: 'deleteNode' }>>().toEqualTypeOf<DeleteNodeCommand>()
expectTypeOf<Extract<DocumentCommand, { kind: 'setStyle' }>>().toEqualTypeOf<SetStyleCommand>()
expectTypeOf<Extract<DocumentCommand, { kind: 'applyImport' }>>().toEqualTypeOf<ApplyImportCommand>()
expectTypeOf<Extract<DocumentCommand, { kind: 'agentAction' }>>().toEqualTypeOf<AgentActionCommand>()

// Every command carries the audit-relevant base fields.
expectTypeOf<DocumentCommand>().toHaveProperty('commandId')
expectTypeOf<DocumentCommand>().toHaveProperty('actorId')
expectTypeOf<DocumentCommand>().toHaveProperty('baseServerSeq')

// CommandResult is deterministic + references the produced op-log update.
expectTypeOf<CommandResult>().toHaveProperty('update').toEqualTypeOf<DocumentUpdate>()
expectTypeOf<CommandResult>().toHaveProperty('inverse').toEqualTypeOf<BinaryUpdate | null>()

// Branded ids reject raw strings.
expectTypeOf<string>().not.toMatchTypeOf<DocumentId>()

// Schema and persistence protocol versions remain independent migration axes.
expectTypeOf<DocumentSnapshot>().toHaveProperty('version').toEqualTypeOf<DocumentVersion>()
expectTypeOf<DocumentVersion>().toHaveProperty('documentSchemaVersion').toEqualTypeOf<number>()
expectTypeOf<DocumentVersion>().toHaveProperty('protocolVersion').toEqualTypeOf<number>()
