import { loadTask6TypeScriptCompilerProvider } from "./validate-algorithm-v0.2.compiler-provider.mjs";
import { deepFreezeTask6Oracle } from "./validate-algorithm-v0.2.core.mjs";
import { TASK6_CONTRACT } from "./validate-algorithm-v0.2.oracles.generated.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export function createTask6CompilerAuditProgram(ts, fileName, sourceText) {
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.TS,
  );
  const compilerOptions = {
    exactOptionalPropertyTypes: true,
    module: ts.ModuleKind.ESNext,
    noEmit: true,
    noErrorTruncation: true,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
  };
  const compilerHost = ts.createCompilerHost(compilerOptions, true);
  const getSourceFile = compilerHost.getSourceFile.bind(compilerHost);
  const fileExists = compilerHost.fileExists.bind(compilerHost);
  const readFile = compilerHost.readFile.bind(compilerHost);
  compilerHost.getSourceFile = (path, languageVersion, onError, shouldCreate) =>
    path === fileName
      ? sourceFile
      : getSourceFile(path, languageVersion, onError, shouldCreate);
  compilerHost.fileExists = (path) => path === fileName || fileExists(path);
  compilerHost.readFile = (path) => path === fileName ? sourceText : readFile(path);
  const program = ts.createProgram([fileName], compilerOptions, compilerHost);
  return {
    checker: program.getTypeChecker(),
    diagnostics: ts.getPreEmitDiagnostics(program),
    program,
    sourceFile,
  };
}

export const TASK6_BRIEF_URL = new URL(
  "../../../.superpowers/sdd/2026-08-24-design-agent-algorithm-v0.2/task-6-brief.md",
  import.meta.url,
);

export const TASK6_TASK5_COMPILER_STUBS = [
  'declare namespace FrozenCandidateSet { interface CANDIDATES { readonly status: "CANDIDATES" } }',
  ...[
    "RunGrant",
    "IntentRevision",
    "PolicyHeads",
    "DependencyHeads",
    "CanonicalHead",
    "ControlEpochs",
    "Requester",
    "Autonomy",
    "Task5PatchMetadata",
    "Task5Patch",
    "Task5Candidate",
    "Task5OwnedDecisionResult",
    "Task5OwnedResumeToken",
    "Task5OwnedKnownCommitState",
  ].map((name) =>
    `interface ${name} { readonly __task5: ${JSON.stringify(name)} }`),
].join("\n");

function readTask6BriefRecord() {
  const brief = readFileSync(TASK6_BRIEF_URL, "utf8");
  const briefSha256 = createHash("sha256").update(brief).digest("hex");
  if (briefSha256 !== TASK6_CONTRACT.briefSha256) {
    throw new Error(
      `Task6 brief SHA mismatch: ${briefSha256}/${TASK6_CONTRACT.briefSha256}`,
    );
  }
  return { brief, briefSha256 };
}

export function task6HydrationCompilerSource(
  { mutation, mutationNumber } = {},
  briefRecord = readTask6BriefRecord(),
) {
  const { brief } = briefRecord;
  const blocks = [...brief.matchAll(/^```ts\n([\s\S]*?)^```$/gm)].map(
    (match) => match[1],
  );
  if (blocks.length !== 11) {
    throw new Error(`Task6 brief TypeScript fence count: ${blocks.length}/11`);
  }
  let hydrationType = "HydratedDomainRecoveryForCase<K>";
  if (mutation === "intersect-before-member-selection") {
    hydrationType =
      'HydratedDomainRecoveryForCase<K> & (K extends {machine:"BRF"} ? {machine:"BRR"} : {})';
  } else if (mutation === "required-never-path") {
    hydrationType =
      'HydratedDomainRecoveryForCase<K> & (K extends {machine:"BRF"} ? {readonly __attackRequired:never} : {})';
  }
  let frozenSource = blocks.join("\n\n");
  if (Number.isInteger(mutationNumber)) {
    frozenSource = task6ApplyExactCompilerMutation(
      frozenSource,
      mutationNumber,
    );
  }
  const harness = [
    "type __HydrationAuditRetainedMembers = DomainRecoveryEligibilityCase extends infer K",
    "  ? K extends DomainRecoveryEligibilityCase",
    `    ? { readonly key: DomainRecoveryHydrationKey<K>; readonly hydration: ${hydrationType} }`,
    "    : never",
    "  : never;",
    'type __Task6EnvelopeDeadlineRetained = Task6Assert<"deadlineAt" extends keyof CanonicalDeliveryEnvelopePreimage<"MM",{input:MemoryCommand},MachineWireRow<"MM">> ? true : false>;',
    'type __Task6DecisionRequestExactNineKeys = Task6Assert<Task6TypeEqual<keyof Task5DecisionRequest,"candidates"|"runGrant"|"intentRevision"|"currentPolicyHeads"|"currentDependencyHeads"|"currentCanonicalHead"|"epochs"|"requester"|"autonomy">>;',
    mutationNumber === 102 ? 'type __M102 = Task6Assert<"projectId" extends keyof ConsumerEffectIdentity<"MM"> ? true : false>;' : '',
    mutationNumber === 86 ? 'type __M86 = Task6Assert<Task6TypeEqual<string extends RestoreContinuation<"MM">["action"]["type"] ? true : false,false>>;' : '',
    mutationNumber === 109 ? 'type __M109 = Task6Assert<Task6TypeEqual<Task6Assignable<{transportKind:string},BoundControlRequest>,false>>;' : '',
    mutationNumber === 110 ? 'type __M110 = Task6Assert<"task5ResumeToken" extends keyof Extract<Task6PendingExpectation,{kind:"BRR_C_PREVIEW"}> ? true : false>;' : '',
    mutationNumber === 131 ? 'type __M131 = Task6Assert<"task5ResumeToken" extends keyof Extract<Task6PendingExpectation,{kind:"RB_C_PREVIEW"}> ? true : false>;' : '',
    mutationNumber === 115 ? 'type __M115 = Task6Assert<Task6TypeEqual<Task5ResumeToken,Task5OwnedResumeToken>>;' : '',
    mutationNumber === 117 ? 'type __M117 = Task6Assert<"sourceEventHash" extends keyof RestoreContinuationIdentity<"MM"> ? true : false>;' : '',
    mutationNumber === 162 ? 'type __M162 = Task6Assert<Task6TypeEqual<Extract<RestoreContinuation<"MM">,{source:{type:"INTERNAL_RETRY"}}> extends {pendingDecisionProof?:never} ? true : false,true>>;' : '',
  ].join("\n");
  return [TASK6_TASK5_COMPILER_STUBS, frozenSource, harness].join("\n\n");
}

export function task6ReplaceExactlyOnce(source, before, after, number) {
  const index = source.indexOf(before);
  if (index < 0 || source.indexOf(before, index + before.length) >= 0) {
    throw new Error(`Task6 compiler mutation ${number} replacement count != 1`);
  }
  return `${source.slice(0, index)}${after}${source.slice(index + before.length)}`;
}

export function task6ApplyExactCompilerMutation(source, number) {
  if (number === 86) {
    let mutatedSource = task6ReplaceExactlyOnce(
      source,
      'type MachineBoundRestorePair<M extends Task6Machine,B> = B extends {source:infer S;action:infer A} ? {source:S & RestoreSource<M>;action:A & RestoreAction<M>} : never',
      'type MachineBoundRestorePair<M extends Task6Machine,B> = B extends {source:infer S;action:infer A} ? {source:S & RestoreSource<M>;action:{type:string}} : never',
      number,
    );
    mutatedSource = task6ReplaceExactlyOnce(
      mutatedSource,
      'RestoreContinuationIdentity<M> & { source: RestoreSource<M>; action: RestoreAction<M> } & (',
      'RestoreContinuationIdentity<M> & { source: RestoreSource<M>; action: {type:string} } & (',
      number,
    );
    return mutatedSource;
  }
  if (number === 241) {
    let mutatedSource = source;
    for (const alias of [
      "MappingGovernanceEffect",
      "MappingGovernanceWriteResult",
      "MappingGovernanceReceipt",
      "MappingGovernanceLookupResult",
    ]) {
      const before = `type ${alias}<M extends GovernanceMachine, P extends GovernancePhase<M>, O extends MappingGovernanceOperation> = M extends GovernanceMachine ? P extends GovernancePhase<M> ? O extends MappingGovernanceOperation`;
      const after = `type ${alias}<M extends GovernanceMachine, P extends GovernancePhase<M>, O extends MappingGovernanceOperation> = M extends GovernanceMachine ? P extends GovernancePhase<M> ? [O] extends [MappingGovernanceOperation]`;
      mutatedSource = task6ReplaceExactlyOnce(
        mutatedSource,
        before,
        after,
        number,
      );
    }
    return mutatedSource;
  }
  const mutations = {
    4: [
      'type CanonicalDeliveryEnvelopePreimage<M extends Task6Machine,T,C extends MachineWireRow<M>> = Omit<Readonly<OutboxCommand<M,T,C>>,"deliveryEnvelopeHash">',
      'type CanonicalDeliveryEnvelopePreimage<M extends Task6Machine,T,C extends MachineWireRow<M>> = Omit<Readonly<OutboxCommand<M,T,C>>,"deliveryEnvelopeHash"|"deadlineAt">',
    ],
    17: [
      'status:"CONFIRMED"\n      ownerAuthorityRef:ID\n      promotionAuthorityReceiptId:ID',
      'status:"CONFIRMED"\n      ownerAuthorityRef:ID',
    ],
    27: [
      '  requester: Requester\n  autonomy: Autonomy\n}>',
      '  requester: Requester\n}>',
    ],
    67: [
      '  retentionPolicyId: ID\n} : never\n\n// Canonical field order is exactly the OutboxCommand declaration order above.',
      '  retentionPolicyId: ID\n : never\n\n// Canonical field order is exactly the OutboxCommand declaration order above.',
    ],
    69: [
      'type MemoryEnvelope = {\n  input: DeliveryInput<"MM",MemoryCommand>',
      'type MemoryEnvelope = {\n  input?: DeliveryInput<"MM",MemoryCommand>',
    ],
    86: [
      'type MachineBoundRestorePair<M extends Task6Machine,B> = B extends {source:infer S;action:infer A} ? {source:S & RestoreSource<M>;action:A & RestoreAction<M>} : never',
      'type MachineBoundRestorePair<M extends Task6Machine,B> = B extends {source:infer S;action:infer A} ? {source:S & RestoreSource<M>;action:{type:string}} : never',
    ],
    102: [
      'type ConsumerEffectIdentity<M extends Task6Machine = Task6Machine, D extends Task6WireKindContract["domainOperationKind"] = Task6DomainOperationKind<M>> = D extends Task6WireKindContract["domainOperationKind"] ? Extract<Task6WireKindContract,{machine:M;domainOperationKind:D}> extends never ? never : {\n  consumer: ConsumerFor<M>\n  tenantId: ID\n  projectId: ID',
      'type ConsumerEffectIdentity<M extends Task6Machine = Task6Machine, D extends Task6WireKindContract["domainOperationKind"] = Task6DomainOperationKind<M>> = D extends Task6WireKindContract["domainOperationKind"] ? Extract<Task6WireKindContract,{machine:M;domainOperationKind:D}> extends never ? never : {\n  consumer: ConsumerFor<M>\n  tenantId: ID',
    ],
    109: [
      'type BoundControlRequest<M extends Task6Machine = Task6Machine> = BoundResumableControlRequest<M> | BoundDeliveryTerminationRequest<M>',
      'type BoundControlRequest<M extends Task6Machine = Task6Machine> = BoundResumableControlRequest<M> | BoundDeliveryTerminationRequest<M> | {transportKind:string}',
    ],
    110: [
      '; cPreviewId: ID; cPreviewHash: Hash; task6ResumeToken: ResumeToken<"BRR">; task5ResumeToken: Task5ResumeToken }',
      '; cPreviewId: ID; cPreviewHash: Hash; task6ResumeToken: ResumeToken<"BRR"> }',
    ],
    115: [
      'type Task5ResumeToken = Task5OwnedResumeToken',
      'type Task5ResumeToken = ResumeToken',
    ],
    117: [
      'type RestoreContinuationIdentity<M extends Task6Machine = Task6Machine> = {\n  machine: M\n  tenantId: ID\n  projectId: ID\n  lineageRootOutboxId: ID\n  parentOutboxId: ID\n  parentDeliveryEpoch: number\n  parentEffectKeyHash: Hash\n  sourceOutboxId: ID\n  sourceDeliveryEpoch: number\n  sourceEffectKeyHash: Hash\n  sourceEventHash: Hash',
      'type RestoreContinuationIdentity<M extends Task6Machine = Task6Machine> = {\n  machine: M\n  tenantId: ID\n  projectId: ID\n  lineageRootOutboxId: ID\n  parentOutboxId: ID\n  parentDeliveryEpoch: number\n  parentEffectKeyHash: Hash\n  sourceOutboxId: ID\n  sourceDeliveryEpoch: number\n  sourceEffectKeyHash: Hash',
    ],
    131: [
      '; cPreviewId: ID; cPreviewHash: Hash; task6ResumeToken: ResumeToken<"RB">; task5ResumeToken: Task5ResumeToken }',
      '; cPreviewId: ID; cPreviewHash: Hash; task6ResumeToken: ResumeToken<"RB"> }',
    ],
    162: [
      '  | (InternalRetryRestoreBinding<M> & { actionHash: Hash; checkpointReceiptId?: never; checkpointHash?: never; pendingDecisionProof?: never; pendingProofHash?: never })',
      '  | (InternalRetryRestoreBinding<M> & { actionHash: Hash; checkpointReceiptId?: never; checkpointHash?: never; pendingDecisionProof: PendingDecisionProof<M>; pendingProofHash: Hash })',
    ],
    230: [
      'type _R26StartLeafTuple = readonly [_R26MmInitialStartWire,_R26MmReplayStartWire,_R26RbInitialStartWire,_R26RbOrdinaryReplayStartWire,_R26RbCausalReplayStartWire,_R26RbCausalStartWire,_R26BrfInitialStartWire,_R26BrfReplayStartWire,_R26BrrInitialStartWire,_R26BrrReplayStartWire]',
      'type _R26StartLeafTuple = readonly [_R26MmInitialStartWire,_R26MmReplayStartWire,_R26RbInitialStartWire,_R26RbOrdinaryReplayStartWire,_R26RbCausalStartWire,_R26BrfInitialStartWire,_R26BrfReplayStartWire,_R26BrrInitialStartWire,_R26BrrReplayStartWire]',
    ],
    239: [
      'type _R26RbOrdinaryReplayStartWire = Extract<OutboxCommand<"RB",SagaEnvelope<"RB",RollbackRequest>>,{inputClass:"START_REPLAY";domainOperationKind:"RB_ROLLBACK"}>',
      'type _R26RbOrdinaryReplayStartWire = Extract<OutboxCommand<"RB",SagaEnvelope<"RB",RollbackRequest>>,{inputClass:"START_REPLAY";domainOperationKind:"__WRONG_OPERATION__"}>',
    ],
    240: [
      '"BRF\\0REPAIR_MAPPING\\0BRF:PRE_CODE_NO_RESOLUTION:0:NONE:NONE\\0BRF_KNOWN_REPAIRABLE_MAPPING":["BRF","REPAIR_MAPPING","BRF:PRE_CODE_NO_RESOLUTION:0:NONE:NONE","BRF_KNOWN_REPAIRABLE_MAPPING"]',
      '"BRF\\0REPAIR_MAPPING\\0BRF:PRE_CODE_NO_RESOLUTION:0:NONE:NONE\\0BRF_KNOWN_REPAIRABLE_MAPPING":["BRF","REPAIR_MAPPING","BRF:PRE_CODE_NO_RESOLUTION:0:NONE:NONE","BRF_KNOWN_DETACHABLE_MAPPING"]',
    ],
    242: [
      'type DomainRecoveryCapabilityCorePreimage<K extends DomainRecoveryEligibilityCase> = Readonly<{\n  capabilitySchemaVersion:"0.2"\n  capabilityId:ID\n  machine:K["machine"]',
      'type DomainRecoveryCapabilityCorePreimage<K extends DomainRecoveryEligibilityCase> = Readonly<{\n  capabilitySchemaVersion:"0.2"\n  capabilityId:ID\n  capabilityHash:Hash\n  machine:K["machine"]',
    ],
    243: [
      'type BrfPhase2MappingRetryExhaustedTruth = BrfPhase2RecoveryBase & {\n  mappingOutbox:Extract<BrfMappingOutboxPostCodeTruth,{state:"PERSISTED"|"CLAIMED"}>',
      'type BrfPhase2MappingRetryExhaustedTruth = BrfPhase2RecoveryBase & {\n  canonicalBindingHash:never\n  mappingOutbox:Extract<BrfMappingOutboxPostCodeTruth,{state:"PERSISTED"|"CLAIMED"}>',
    ],
    244: [
      'type Task6SelectRequiredFieldMember<T,K extends keyof T,Wanted> =\n  T extends unknown\n    ? [Extract<T[K],Wanted>] extends [never]\n      ? never\n      : Omit<T,K> & { [P in K]-?: Extract<T[P],Wanted> }\n    : never',
      'type Task6SelectRequiredFieldMember<T,K extends keyof T,Wanted> =\n  Omit<T,K> & { [P in K]-?: Extract<T[P],Wanted> }',
    ],
    245: [
      'causeTruthHash: Hash | null\n  canonicalBindingHash: B\n  exactTarget: T',
      'causeTruthHash: Hash | null\n  canonicalBindingHash: Hash | null\n  exactTarget: T',
    ],
  };
  const mutation = mutations[number];
  if (!mutation) throw new Error(`unsupported Task6 compiler mutation ${number}`);
  return task6ReplaceExactlyOnce(source, mutation[0], mutation[1], number);
}

export function task6FindTypeAlias(ts, sourceFile, name) {
  return sourceFile.statements.find(
    (statement) => ts.isTypeAliasDeclaration(statement) &&
      statement.name.text === name,
  );
}

export function task6FindVariableDeclaration(ts, sourceFile, name) {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
        return declaration;
      }
    }
  }
  return undefined;
}

export function task6RequiredNeverAudit(ts, checker, type, location, ancestors, depth = 0) {
  if (
    type.flags & ts.TypeFlags.Never ||
    checker.typeToString(type, location, ts.TypeFormatFlags.NoTruncation) === "never"
  ) return { neverPaths: 1, anyOrUnknown: 0, depthTruncations: 0 };
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) {
    return { neverPaths: 0, anyOrUnknown: 1, depthTruncations: 0 };
  }
  if (depth > 64) {
    return { neverPaths: 0, anyOrUnknown: 0, depthTruncations: 1 };
  }
  const primitiveFlags =
    ts.TypeFlags.StringLike |
    ts.TypeFlags.NumberLike |
    ts.TypeFlags.BooleanLike |
    ts.TypeFlags.BigIntLike |
    ts.TypeFlags.ESSymbolLike |
    ts.TypeFlags.Null |
    ts.TypeFlags.Undefined |
    ts.TypeFlags.Void;
  if (type.flags & primitiveFlags) {
    return { neverPaths: 0, anyOrUnknown: 0, depthTruncations: 0 };
  }
  const typeId = type.id;
  if (typeId !== undefined && ancestors.has(typeId)) {
    return { neverPaths: 0, anyOrUnknown: 0, depthTruncations: 0 };
  }
  if (typeId !== undefined) ancestors.add(typeId);
  const result = { neverPaths: 0, anyOrUnknown: 0, depthTruncations: 0 };
  const merge = (child) => {
    result.neverPaths += child.neverPaths;
    result.anyOrUnknown += child.anyOrUnknown;
    result.depthTruncations += child.depthTruncations;
  };
  if (type.isUnion?.()) {
    for (const member of type.types) {
      merge(task6RequiredNeverAudit(
        ts,
        checker,
        member,
        location,
        ancestors,
        depth + 1,
      ));
    }
  } else if (checker.isTupleType(type) || checker.isArrayType(type)) {
    for (const member of type.typeArguments ?? []) {
      merge(task6RequiredNeverAudit(
        ts,
        checker,
        member,
        location,
        ancestors,
        depth + 1,
      ));
    }
  } else {
    for (const property of checker.getPropertiesOfType(type)) {
      if (property.flags & ts.SymbolFlags.Optional) continue;
      const declaration = property.valueDeclaration ?? property.declarations?.[0] ?? location;
      merge(task6RequiredNeverAudit(
        ts,
        checker,
        checker.getTypeOfSymbolAtLocation(property, declaration),
        declaration,
        ancestors,
        depth + 1,
      ));
    }
  }
  if (typeId !== undefined) ancestors.delete(typeId);
  return result;
}

const task6BaselineCompilerAuditCache = new Map();

export function auditTask6HydrationTypesWithTypeScript(options = {}) {
  // Resolve and authenticate the provider before consulting the cache. An
  // invalid later override must never inherit an earlier successful audit.
  const provider = loadTask6TypeScriptCompilerProvider(
    options.typescriptModulePath,
  );
  const briefRecord = readTask6BriefRecord();
  const normalizedOptions = {
    mutation: options.mutation ?? null,
    mutationNumber: options.mutationNumber ?? null,
  };
  const cacheKey = JSON.stringify({
    briefSha256: briefRecord.briefSha256,
    options: normalizedOptions,
    providerIdentity: provider.identity,
    providerSha256: provider.sha256,
  });
  const cacheable = normalizedOptions.mutation === null &&
    normalizedOptions.mutationNumber === null;
  if (cacheable && task6BaselineCompilerAuditCache.has(cacheKey)) {
    return task6BaselineCompilerAuditCache.get(cacheKey);
  }
  const ts = provider.compiler;
  const fileName = "task6-hydration-audit.ts";
  const sourceText = task6HydrationCompilerSource(options, briefRecord);
  const { checker, diagnostics, sourceFile } = createTask6CompilerAuditProgram(
    ts,
    fileName,
    sourceText,
  );
  if (diagnostics.length > 0) {
    throw new Error(
      `Task6 Compiler API source diagnostics: ${diagnostics.map(({ code }) => code).join(",")}`,
    );
  }
  const hydrationAlias = task6FindTypeAlias(
    ts,
    sourceFile,
    "__HydrationAuditRetainedMembers",
  );
  const optionalAlias = task6FindTypeAlias(
    ts,
    sourceFile,
    "__HydrationAuditOptionalNeverControl",
  );
  const deadAlias = task6FindTypeAlias(
    ts,
    sourceFile,
    "__HydrationAuditDeadUnionControl",
  );
  const hydrationOrderDeclaration = task6FindVariableDeclaration(
    ts,
    sourceFile,
    "TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_ORDER",
  );
  if (!hydrationAlias || !optionalAlias || !deadAlias || !hydrationOrderDeclaration) {
    throw new Error("Task6 Compiler API audit aliases are missing");
  }
  const retainedType = checker.getTypeFromTypeNode(hydrationAlias.type);
  const retainedMembers = retainedType.isUnion?.()
    ? retainedType.types
    : [retainedType];
  if (retainedMembers.length !== 165) {
    throw new Error(`Task6 retained hydration members: ${retainedMembers.length}/165`);
  }
  const grouped = new Map();
  let requiredNeverPathCount = 0;
  for (const member of retainedMembers) {
    const keySymbol = checker.getPropertyOfType(member, "key");
    const hydrationSymbol = checker.getPropertyOfType(member, "hydration");
    if (!keySymbol || !hydrationSymbol) {
      throw new Error("Task6 retained hydration member lacks key/hydration");
    }
    const keyDeclaration = keySymbol.valueDeclaration ?? keySymbol.declarations?.[0] ?? hydrationAlias;
    const hydrationDeclaration =
      hydrationSymbol.valueDeclaration ?? hydrationSymbol.declarations?.[0] ?? hydrationAlias;
    const keyType = checker.getTypeOfSymbolAtLocation(keySymbol, keyDeclaration);
    const key = keyType.value ?? checker.typeToString(keyType, keyDeclaration).replace(/^"|"$/g, "");
    const hydrationType = checker.getTypeOfSymbolAtLocation(
      hydrationSymbol,
      hydrationDeclaration,
    );
    const audit = task6RequiredNeverAudit(
      ts,
      checker,
      hydrationType,
      hydrationDeclaration,
      new Set(),
    );
    requiredNeverPathCount += audit.neverPaths;
    const failed = audit.neverPaths > 0 ||
      audit.anyOrUnknown > 0 ||
      audit.depthTruncations > 0;
    const group = grouped.get(key) ?? { members: 0, failed: false };
    group.members += 1;
    group.failed ||= failed;
    grouped.set(key, group);
  }
  const hydrationOrderType = checker.getTypeAtLocation(hydrationOrderDeclaration.name);
  const expectedKeyOrder = (hydrationOrderType.typeArguments ?? []).map(
    (type) => type.value ?? checker.typeToString(type),
  );
  if (
    expectedKeyOrder.length !== 99 ||
    grouped.size !== 99 ||
    expectedKeyOrder.some((key) => !grouped.has(key))
  ) {
    throw new Error(
      `Task6 hydration key order mismatch: ${grouped.size}/${expectedKeyOrder.length}`,
    );
  }
  const orderedGroups = expectedKeyOrder.map((key) => grouped.get(key));
  const optionalType = checker.getTypeFromTypeNode(optionalAlias.type);
  const optionalAudit = task6RequiredNeverAudit(
    ts,
    checker,
    optionalType,
    optionalAlias,
    new Set(),
  );
  const deadChildren = ts.isUnionTypeNode(deadAlias.type)
    ? deadAlias.type.types
    : [deadAlias.type];
  const deadAudit = deadChildren.reduce(
    (total, node) => {
      const audit = task6RequiredNeverAudit(
        ts,
        checker,
        checker.getTypeFromTypeNode(node),
        node,
        new Set(),
      );
      return total + audit.neverPaths + audit.anyOrUnknown + audit.depthTruncations;
    },
    0,
  );
  const affectedQuartets = orderedGroups.filter(({ failed }) => failed).length;
  const result = deepFreezeTask6Oracle({
    typescriptVersion: ts.version,
    quartets: grouped.size,
    nonNeverQuartets: grouped.size - affectedQuartets,
    affectedQuartets,
    requiredNeverPathCount,
    selfControls: {
      optionalNever:
        optionalAudit.neverPaths +
        optionalAudit.anyOrUnknown +
        optionalAudit.depthTruncations,
      deadSibling: deadAudit,
    },
  });
  if (cacheable) task6BaselineCompilerAuditCache.set(cacheKey, result);
  return result;
}
