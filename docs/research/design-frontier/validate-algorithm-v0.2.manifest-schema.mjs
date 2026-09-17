import { issue } from "./validate-algorithm-v0.2.core.mjs";
import { TASK6_NAMED_CONTRACT_SHA256 } from "./validate-algorithm-v0.2.oracles.generated.mjs";

function parseTupleContractSchema(source) {
  return Object.fromEntries(source.trim().split("\n").map((line) => {
    const [key, lengths, positions] = line.split("|");
    return [key, {
      kind: "tuple-rows",
      lengths: lengths.split(",").map(Number),
      positions: positions.split(","),
    }];
  }));
}

const TASK6_TUPLE_CONTRACT_SCHEMA = parseTupleContractSchema(`
TASK6_M_ADAPTER_TRIPLES|5|string,string,string,string,string
TASK6_M_NONTERMINAL_ADAPTER_CONTRACTS|5|string,string,string,string,string
TASK6_DECISION_CONTRACTS|2|string,array
TASK6_CONSUMER_DECISIONS|2|string,array
TASK6_EFFECT_FENCE_CONTRACTS|2|string,array
TASK6_PAUSED_STATE_COVERAGE|2|string,string
TASK6_DELIVERY_TERMINATION_SETTLEMENT_CONTRACTS|10|string,string,string,string,string,string,string,array,array,string
TASK6_WIRE_OUTPUT_CONTRACTS|5|string,string,array,string,string
TASK6_CLAIM_READ_ONLY_PROJECTION_CONTRACTS|5|string,string,string,array,string
TASK6_CONTINUATION_EFFECT_RESULT_CONTRACTS|2|string,string
TASK6_EFFECT_RESULT_CONTRACTS|6|string,string,string,array,null/string,array
TASK6_DEAD_LETTER_EFFECT_RESULT_CONTRACTS|6|string,string,string,string,string,string
TASK6_ACKED_PRIOR_RESULT_READ_ONLY_CONTRACTS|6,8|string,string,string,string,string,string,string,string
TASK6_MAPPING_WAIT_PROJECTION_CONTRACTS|5|string,array,string,array,string
TASK6_C_PREVIEW_WAIT_CONTRACTS|7|string,string,string,string,string,string,string
TASK6_HUMAN_WAIT_CHECKPOINT_CONTRACTS|7|string,string,string,string,string,string,string
TASK6_TAKEOVER_EXISTING_CHECKPOINT_CONTRACTS|4|string,string,string,array
TASK6_CONTROL_CONTEXT_ACTION_CONTRACTS|6|string,string,string,array,string,string
TASK6_PENDING_PROOF_ACK_RECONCILE_CONTRACTS|6|string,string,string,string,string,array
TASK6_CONTINUATION_ACTION_OWNERSHIP_CONTRACTS|5|string,string,string,string,string
TASK6_HUMAN_CONTROL_ONE_SHOT_CONTRACTS|7|string,array,null/string,null/string,null/string,string,string
TASK6_VIRTUAL_ACTION_GRAPH_CONTRACTS|6|string,string,string,array,string,null
TASK6_RESTORE_TARGET_CONTRACTS|2|string,array
TASK6_EXTERNAL_MAPPING_ACK_RECOVERY_INGRESS_CONTRACTS|20|string,string,array,array,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string
TASK6_EXTERNAL_DOMAIN_RECOVERY_INGRESS_CONTRACTS|8|string,string,string,string,string,string,string,string
TASK6_DOMAIN_RECOVERY_RESOLUTION_TRUTH_CONTRACTS|5|string,string,string,string,string
TASK6_EXTERNAL_RECOVERY_VIRTUAL_EDGE_CONTRACTS|7|string,string,string,string,string,string,string
TASK6_MAPPING_ACK_RECOVERY_EXACT_EQUALITY_CONTRACTS|18|string,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string
TASK6_BRR_MAPPING_OUTBOX_ID_EQUALITY_CONTRACTS|5|string,string,string,string,string
TASK6_OUTCOME_RECOVERY_LEGAL_INGRESS_CONTRACTS|4|string,string,array,string
TASK6_WIRE_KIND_CONTRACTS|6|string,string,string,string,string,string
TASK6_WIRE_CORRELATION_DECISIONS|5|string,string,string,string,string
TASK6_MM_INPUT_INTEGRITY_CAUSE_CONTRACTS|3|string,string,string
TASK6_DELIVERY_TERMINATION_MACHINE_CONTRACTS|5|string,string,string,string,string
TASK6_RECOVERY_ELIGIBILITY_PREDICATES|4|string,string,string,string
TASK6_RECOVERY_PUBLICATION_PROJECTION_CONTRACTS|3|string,string,array
TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_CONTRACTS|4|string,string,string,string
TASK6_RECOVERY_ELIGIBILITY_CANONICAL_BINDING_CONTRACTS|5|string,string,string,string,string
TASK6_RECOVERY_CANONICAL_BINDING_ADVERSARIAL_FIXTURES|6|string,null/string,null/string,null/string,null/string,string
TASK6_RECOVERY_COMMAND_ROUTING_CONTRACTS|7|string,string,string,string,string,null/string,string
TASK6_MAPPING_RETRY_EXHAUSTION_CONTRACTS|9|string,string,string,string,string,string,string,string,string
TASK6_RB_CAUSAL_RECOVERY_START_CONTRACTS|4|string,string,string,string
TASK6_AUTHORITATIVE_EVIDENCE_CONTRACTS|6|string,string,string,string,string,string
TASK6_RB_RESOURCE_EVIDENCE_PROJECTION_CONTRACTS|5|string,string,string,null/string,null/string
TASK6_PAYLOAD_HASH_DOMAIN_CONTRACTS|6|string,string,string,string,string,string
TASK6_START_HASH_OWNER_CONTRACTS|6|string,string,string,string,array,string
TASK6_REPLAY_REQUEST_DELIVERY_CONTRACTS|10|string,string,string,string,string,string,string,string,null/string,string
TASK6_REPLAY_STABLE_IDENTITY_CONTRACTS|7|string,string,string,string,string,string,string
TASK6_MM_DURABLE_STATUS_CONTRACTS|5|string,string,string,string,string
TASK6_EXHAUSTED_SCHEDULE_RESTORE_CONTRACTS|6|string,string,string,string,string,array
TASK6_SUCCESSOR_PHYSICAL_INGRESS_CONTRACTS|3|string,string,string
TASK6_OUTCOME_TRUTH_CONTRACTS|5|string,string,string,array,array
TASK6_BRIDGE_PHASE_INDEX_CONTRACTS|5|string,string,array,array,array
TASK6_BRR_CLAIM_STATE_CONTRACTS|3|string,array,array
TASK6_BRF_MAPPING_OUTBOX_STATE_CONTRACTS|3|string,array,array
TASK6_INTERNAL_MAPPING_SETTLEMENT_CONTRACTS|4|string,null/string,array,array
TASK6_INTERNAL_MAPPING_RESULT_RECEIPT_CONTRACTS|9|string,string,string,string,string,string,string,array,array
TASK6_INTERNAL_MAPPING_RESULT_ROUTER_CAUSE_CONTRACTS|6|string,string,string,string,string,array
TASK6_PHASE_MAPPING_SETTLEMENT_TUPLE_CONTRACTS|5|string,number,string,string,array
TASK6_INTERNAL_MAPPING_DEAD_LETTER_CAUSE_CONTRACTS|10,11|string,string,array,string,string,string,string,string,array/string,array,array
TASK6_BRF_GOVERNANCE_PHASE_PROJECTION_CONTRACTS|5|string,string,string,string,string
TASK6_BRF_GOVERNANCE_RECONCILE_PHASE_BINDING_CONTRACTS|8|string,string,string,string,string,string,string,string
TASK6_BRR_GOVERNANCE_PHASE_PROJECTION_CONTRACTS|5|string,string,string,string,string
TASK6_BRR_GOVERNANCE_RECONCILE_PHASE_BINDING_CONTRACTS|10|string,string,string,string,string,string,string,string,string,string
TASK6_GOVERNANCE_EFFECT_RECEIPT_RESOURCE_EQUALITY_CONTRACTS|6|string,string,string,null/string,null/string,string
TASK6_GOVERNANCE_OPERATION_HASH_CONTRACTS|4|string,string,string,string
TASK6_INTERNAL_MAPPING_ACK_PENDING_PATH_CONTRACTS|9|string,string,string,string,string,array,string,string,array
TASK6_POSTCOMMIT_CAUSE_TRUTH_CONTRACTS|3|string,array,array
TASK6_BRIDGE_PHASE_CAUSE_RESOURCE_CORRELATION_CONTRACTS|6|string,string,string,string,string,string
TASK6_PRECOMMIT_GOVERNANCE_TRUTH_CONTRACTS|6|string,number,string,array,array,array
TASK6_NONDECISION_OUTDEGREE_CONTRACTS|2|string,array
TASK6_PROCESS_EDGE_CONTRACTS|2|string,array
`);

const TASK6_STRING_LIST_CONTRACT_KEYS = new Set(`
TASK6_RB_POSTCOMMIT_REAUTHORIZATION_BINDING_FIELDS
TASK6_CAUSAL_ROLLBACK_SCHEDULE_CONTRACT
TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_ORDER
TASK6_DOMAIN_RECOVERY_CAPABILITY_CORE_PREIMAGE_FIELDS
TASK6_DOMAIN_RECOVERY_CAPABILITY_RETRY_PREIMAGE_FIELDS
TASK6_DOMAIN_RECOVERY_INTENT_BINDING_PREIMAGE_FIELDS
TASK6_RB_RESOURCE_TRUTH_HASH_PREIMAGE
TASK6_EFFECT_IDENTITY_FIELDS
TASK6_CONTINUATION_BINDING_FIELDS
TASK6_GOVERNANCE_BINDING_HASH_PREIMAGE
TASK6_BRIDGE_PARTIAL_INGRESS_TARGETS
TASK6_BRIDGE_PRESERVE_PRIOR_PROJECTION_INGRESS_KEYS
TASK6_EXACT_SINK_IDS
TASK6_EXTERNAL_TERMINAL_TARGET_IDS
TASK6_ROOT_IDS
TASK6_EXTERNAL_RECOVERY_PRODUCER_ROOT_IDS
TASK6_DURABLE_EFFECT_IDS
`.trim().split("\n"));

function parseFieldContractSchema(source, kind) {
  return Object.fromEntries(source.trim().split("\n").map((line) => {
    const separator = line.indexOf("|");
    const key = line.slice(0, separator);
    const fields = Object.fromEntries(line.slice(separator + 1).split(",").map(
      (fieldSpec) => {
        const [rawName, kinds] = fieldSpec.split(":");
        const optional = rawName.startsWith("?");
        return [optional ? rawName.slice(1) : rawName, { optional, kinds }];
      },
    ));
    return [key, { kind, fields }];
  }));
}

const TASK6_OBJECT_ROW_CONTRACT_SCHEMA = parseFieldContractSchema(`
TASK6_ONE_SHOT_REAUTHORIZE_EMISSION_CONTRACTS|consumedBindingFields:array,emittedContinuationPayload:null,emittedRestoreAction:null,guard:string,source:string,target:string
TASK6_SUCCESSOR_COMMAND_CONTRACTS|actionBinding:string,bound:string,category:string,deliveryInputType:string,effect:string,effectBinding:string,fence:string,guard:string,lineageBinding:string,nextConsumer:string,parentBinding:string,payloadBinding:string,restoreActionSchema:null/string,?resultResolution:object,retryExistingPayload:boolean,source:string,sourceArm:string,startPayloadSchema:null/string,virtualDispatcherTarget:string,virtualNextRoot:string
TASK6_SUCCESSOR_VERIFIED_RESULT_RESOLUTION_CONTRACTS|?continuationPair:array,?domainEffectContract:array,effect:string,resultContractFamily:string,sourceCommandRow:number,type:string,verifiedResultNode:string
TASK6_VIRTUAL_SUCCESSOR_GRAPH_CONTRACTS|counter:string,deliveryInputType:string,from:string,id:string,limit:string,resultContractFamily:string,resultResolutionType:string,revision:string,sameKeyWriterRetryInvariant:string,sourceCommandRow:number,to:string,viaDispatcher:string
TASK6_VIRTUAL_SUCCESSOR_BACKEDGE_CONTRACTS|bound:string,from:string,id:string,resultContractFamily:string,resultResolutionType:string,to:string,writerRetryInvariant:string
TASK6_LOOP_CONTRACTS|backoff:string,budgetLabel:string,counter:string,deadline:string,exhaustedPairs:array,exhaustionResults:array,from:string,id:string,limit:string,to:string
`, "object-rows");

const TASK6_OBJECT_CONTRACT_SCHEMA = parseFieldContractSchema(`
TASK6_EXTERNAL_DOMAIN_RECOVERY_COMMON_CONTRACT|generation:string,identity:string,publishedCapabilityForbids:array,serverSequence:array,settlement:string,untrustedIntentOwns:array
TASK6_EXTERNAL_RECOVERY_SCC_ORACLE|baseEdgeCount:number,baseNodeCount:number,composedEdgeCount:number,composedNodeCount:number,contractRows:number,declaredExternalEdgesOutsideRawScc:number,declaredExternalEdgesPerRawSccDistribution:array,rawExternalRecoverySccCount:number,rawExternalRecoverySccSizeDistribution:array,reducedExternalRecoverySccCount:number,requirement:string,semanticCycles:array,virtualEdgeMultiplicity:number
TASK6_DOMAIN_RECOVERY_HYDRATION_COUNTS|BRF:number,BRR:number,total:number
TASK6_HYDRATION_EXTERNAL_COMPILER_AUDIT_ORACLE|affectedQuartets:number,nonNeverQuartets:number,quartets:number,repairedBaselineDelta:object,requiredNeverPathCount:number,selfControls:object,typescriptVersion:string
TASK6_DOMAIN_RECOVERY_CAPABILITY_HASH_CONTRACT|canonicalEncoding:string,coreFieldCount:number,excludedFromCapabilityPreimage:array,immutablePublisher:string,retryFieldCount:number,verificationOrder:array
TASK6_RECOVERY_EXACT_TUPLE_ORACLE|brfOrder:array,brrOrder:array,exactPublicationProjectionRows:number,explicitlyEmptyProjectionRows:array,requirement:string
TASK6_DELIVERY_ENVELOPE_PREIMAGE_CONTRACT|derivedFieldExclusionsBeyondDeliveryEnvelopeHash:array,equality:string,excluded:array,included:array,type:string
TASK6_SAME_EXISTING_PAYLOAD_BINDING|canonicalFields:array,equalityRequirement:string,fieldName:string
TASK6_SUCCESSOR_CATEGORY_COUNTS|RB_RECOVERY:number,REPLAY:number,RESUME:number,RETRY:number,TOTAL:number
TASK6_SUCCESSOR_PHYSICAL_AND_RESULT_ORACLE|continuationResultRows:number,dedicatedDomainEffectRows:array,domainEffectResultRows:number,exactPhysicalIngressDistinctTupleCount:number,exactPhysicalIngressMultiplicity:number,requirements:array,successorRows:number
TASK6_VIRTUAL_SUCCESSOR_SCC_ORACLE|base:string,baseEdgeCount:number,baseNodeCount:number,composedEdgeCount:number,composedNodeCount:number,declaredBoundedEdgesOutsideRawScc:number,declaredVirtualBackedgesPerRawSccDistribution:array,distinctVerifiedReceiptSources:number,rawVirtualSccCount:number,rawVirtualSccSizeDistribution:array,reducedVirtualSccCount:number,requirements:array,virtualEdgeMultiplicity:number
TASK6_SAME_ACTION_REENTRY_ORACLE|oneShotEmissionRows:number,projectedEdgeMultiplicity:number,projectedNodeCount:number,projectedSccCount:number,projectedUniqueEdgeCount:number,requirements:array,virtualActionRows:number
TASK6_REACHABILITY_CONTRACT|deliveryRoots:array,externalProducerRoots:array,externalTargetOnlyAllowlist:array,requirement:string,roots:array,unreachableTask6OwnedAllowlist:array,zeroTask6IndegreeAllowlist:array
TASK6_SCC_ORACLE|declaredGraphBackedgesOutsideRawScc:number,declaredGraphBackedgesPerRawSccDistribution:array,graphBackedgeIds:array,rawSccCount:number,rawSccSizeDistribution:array,reducedEdgeCount:number,reducedSccCount:number,requirements:array
`, "object");

const TASK6_RECORD_CONTRACT_SCHEMA = {
  TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_MAP: {
    kind: "record",
    minimumKeys: 99,
    valueKinds: "array",
  },
  TASK6_BRIDGE_CLOSED_PROJECTION_DESCRIPTORS: {
    kind: "record",
    minimumKeys: 29,
    valueKinds: "object",
  },
};

function parseNestedArraySchema(source) {
  return Object.fromEntries(source.trim().split("\n").map((line) => {
    const [key, position, mode, kinds] = line.split("|");
    return [`${key}:${position}`, mode === "items"
      ? { kind: "items", kinds }
      : { kind: "tuples", lengths: mode.split(",").map(Number), positions: kinds.split(",") }];
  }));
}

export const TASK6_NESTED_ARRAY_SCHEMA = Object.freeze(parseNestedArraySchema(`
TASK6_DECISION_CONTRACTS|1|2|string,string
TASK6_CONSUMER_DECISIONS|1|2|string,string
TASK6_EFFECT_FENCE_CONTRACTS|1|2|string,string
TASK6_DELIVERY_TERMINATION_SETTLEMENT_CONTRACTS|7|items|string
TASK6_DELIVERY_TERMINATION_SETTLEMENT_CONTRACTS|8|items|string
TASK6_WIRE_OUTPUT_CONTRACTS|2|items|string
TASK6_CLAIM_READ_ONLY_PROJECTION_CONTRACTS|3|items|string
TASK6_EFFECT_RESULT_CONTRACTS|3|items|string
TASK6_EFFECT_RESULT_CONTRACTS|5|items|string
TASK6_MAPPING_WAIT_PROJECTION_CONTRACTS|1|items|string
TASK6_MAPPING_WAIT_PROJECTION_CONTRACTS|3|items|string
TASK6_TAKEOVER_EXISTING_CHECKPOINT_CONTRACTS|3|2|string,string
TASK6_CONTROL_CONTEXT_ACTION_CONTRACTS|3|items|string
TASK6_PENDING_PROOF_ACK_RECONCILE_CONTRACTS|5|items|string
TASK6_HUMAN_CONTROL_ONE_SHOT_CONTRACTS|1|items|string
TASK6_VIRTUAL_ACTION_GRAPH_CONTRACTS|3|items|string
TASK6_RESTORE_TARGET_CONTRACTS|1|2|string,string
TASK6_EXTERNAL_MAPPING_ACK_RECOVERY_INGRESS_CONTRACTS|2|items|string
TASK6_EXTERNAL_MAPPING_ACK_RECOVERY_INGRESS_CONTRACTS|3|items|string
TASK6_OUTCOME_RECOVERY_LEGAL_INGRESS_CONTRACTS|2|items|string
TASK6_RECOVERY_PUBLICATION_PROJECTION_CONTRACTS|2|items|string
TASK6_START_HASH_OWNER_CONTRACTS|4|items|string
TASK6_EXHAUSTED_SCHEDULE_RESTORE_CONTRACTS|5|items|string
TASK6_OUTCOME_TRUTH_CONTRACTS|3|items|string
TASK6_OUTCOME_TRUTH_CONTRACTS|4|items|string
TASK6_BRIDGE_PHASE_INDEX_CONTRACTS|2|items|number
TASK6_BRIDGE_PHASE_INDEX_CONTRACTS|3|items|string
TASK6_BRIDGE_PHASE_INDEX_CONTRACTS|4|items|string
TASK6_BRR_CLAIM_STATE_CONTRACTS|1|items|string
TASK6_BRR_CLAIM_STATE_CONTRACTS|2|items|string
TASK6_BRF_MAPPING_OUTBOX_STATE_CONTRACTS|1|items|string
TASK6_BRF_MAPPING_OUTBOX_STATE_CONTRACTS|2|items|string
TASK6_INTERNAL_MAPPING_SETTLEMENT_CONTRACTS|2|items|string
TASK6_INTERNAL_MAPPING_SETTLEMENT_CONTRACTS|3|items|string
TASK6_INTERNAL_MAPPING_RESULT_RECEIPT_CONTRACTS|7|items|string
TASK6_INTERNAL_MAPPING_RESULT_RECEIPT_CONTRACTS|8|items|string
TASK6_INTERNAL_MAPPING_RESULT_ROUTER_CAUSE_CONTRACTS|5|items|string
TASK6_PHASE_MAPPING_SETTLEMENT_TUPLE_CONTRACTS|4|items|string
TASK6_INTERNAL_MAPPING_DEAD_LETTER_CAUSE_CONTRACTS|2|items|string
TASK6_INTERNAL_MAPPING_DEAD_LETTER_CAUSE_CONTRACTS|8|items|string
TASK6_INTERNAL_MAPPING_DEAD_LETTER_CAUSE_CONTRACTS|9|items|string
TASK6_INTERNAL_MAPPING_DEAD_LETTER_CAUSE_CONTRACTS|10|items|string
TASK6_INTERNAL_MAPPING_ACK_PENDING_PATH_CONTRACTS|5|items|string
TASK6_INTERNAL_MAPPING_ACK_PENDING_PATH_CONTRACTS|8|items|string
TASK6_POSTCOMMIT_CAUSE_TRUTH_CONTRACTS|1|items|string
TASK6_POSTCOMMIT_CAUSE_TRUTH_CONTRACTS|2|items|string
TASK6_PRECOMMIT_GOVERNANCE_TRUTH_CONTRACTS|3|items|string
TASK6_PRECOMMIT_GOVERNANCE_TRUTH_CONTRACTS|4|items|string
TASK6_PRECOMMIT_GOVERNANCE_TRUTH_CONTRACTS|5|items|string
TASK6_NONDECISION_OUTDEGREE_CONTRACTS|1|2|string,string
TASK6_PROCESS_EDGE_CONTRACTS|1|2|string,string
`));

function parseNestedContractSchema(source) {
  return source.trim().split("\n").map((line) => {
    const [key, rawPath, mode, kinds] = line.split("|");
    const path = rawPath === "" ? [] : rawPath.split(".").map((part) =>
      /^\d+$/.test(part) ? Number(part) : part
    );
    let shape;
    if (mode === "items") shape = { kind: "items", kinds };
    else if (mode === "object") {
      shape = {
        kind: "object-fields",
        fields: Object.fromEntries(kinds.split(",").map((fieldSpec) => {
          const [field, fieldKinds] = fieldSpec.split(":");
          return [field, { optional: false, kinds: fieldKinds }];
        })),
      };
    } else if (mode.startsWith("tuples:")) {
      shape = {
        kind: "tuples",
        lengths: mode.slice("tuples:".length).split(",").map(Number),
        positions: kinds.split(","),
      };
    } else {
      shape = {
        kind: "tuple",
        lengths: mode.slice("tuple:".length).split(",").map(Number),
        positions: kinds.split(","),
      };
    }
    return Object.freeze({ key, path: Object.freeze(path), shape: Object.freeze(shape) });
  });
}

// Every container below is consumed structurally by a semantic validator.  The
// paths are relative to one row for row collections, the contract object for
// object contracts, and one record value for record contracts.
export const TASK6_NESTED_CONTRACT_SCHEMA = Object.freeze(parseNestedContractSchema(`
TASK6_ONE_SHOT_REAUTHORIZE_EMISSION_CONTRACTS|consumedBindingFields|items|string
TASK6_SUCCESSOR_COMMAND_CONTRACTS|resultResolution|object|type:string,verifiedResultNode:string,resultContractFamily:string
TASK6_SUCCESSOR_VERIFIED_RESULT_RESOLUTION_CONTRACTS|continuationPair|tuple:2|string,string
TASK6_SUCCESSOR_VERIFIED_RESULT_RESOLUTION_CONTRACTS|domainEffectContract|tuple:6|string,string,string,array,string,array
TASK6_SUCCESSOR_VERIFIED_RESULT_RESOLUTION_CONTRACTS|domainEffectContract.3|items|string
TASK6_SUCCESSOR_VERIFIED_RESULT_RESOLUTION_CONTRACTS|domainEffectContract.5|items|string
TASK6_LOOP_CONTRACTS|exhaustedPairs|tuples:2|string,string
TASK6_LOOP_CONTRACTS|exhaustionResults|items|string
TASK6_EXTERNAL_DOMAIN_RECOVERY_COMMON_CONTRACT|publishedCapabilityForbids|items|string
TASK6_EXTERNAL_DOMAIN_RECOVERY_COMMON_CONTRACT|serverSequence|items|string
TASK6_EXTERNAL_DOMAIN_RECOVERY_COMMON_CONTRACT|untrustedIntentOwns|items|string
TASK6_EXTERNAL_RECOVERY_SCC_ORACLE|declaredExternalEdgesPerRawSccDistribution|tuples:2|number,number
TASK6_EXTERNAL_RECOVERY_SCC_ORACLE|rawExternalRecoverySccSizeDistribution|tuples:2|number,number
TASK6_EXTERNAL_RECOVERY_SCC_ORACLE|semanticCycles|items|string
TASK6_HYDRATION_EXTERNAL_COMPILER_AUDIT_ORACLE|selfControls|object|optionalNever:number,deadSibling:number
TASK6_HYDRATION_EXTERNAL_COMPILER_AUDIT_ORACLE|repairedBaselineDelta|object|affectedQuartets:string,requiredNeverPathCount:string,mappingGovernance:string,remainder:string,mappingDelivery:string
TASK6_DOMAIN_RECOVERY_CAPABILITY_HASH_CONTRACT|excludedFromCapabilityPreimage|items|string
TASK6_DOMAIN_RECOVERY_CAPABILITY_HASH_CONTRACT|verificationOrder|items|string
TASK6_RECOVERY_EXACT_TUPLE_ORACLE|brfOrder|items|string
TASK6_RECOVERY_EXACT_TUPLE_ORACLE|brrOrder|items|string
TASK6_RECOVERY_EXACT_TUPLE_ORACLE|explicitlyEmptyProjectionRows|items|string
TASK6_DELIVERY_ENVELOPE_PREIMAGE_CONTRACT|derivedFieldExclusionsBeyondDeliveryEnvelopeHash|items|string
TASK6_DELIVERY_ENVELOPE_PREIMAGE_CONTRACT|excluded|items|string
TASK6_DELIVERY_ENVELOPE_PREIMAGE_CONTRACT|included|items|string
TASK6_SAME_EXISTING_PAYLOAD_BINDING|canonicalFields|items|string
TASK6_SUCCESSOR_PHYSICAL_AND_RESULT_ORACLE|dedicatedDomainEffectRows|items|string
TASK6_SUCCESSOR_PHYSICAL_AND_RESULT_ORACLE|requirements|items|string
TASK6_VIRTUAL_SUCCESSOR_SCC_ORACLE|declaredVirtualBackedgesPerRawSccDistribution|tuples:2|number,number
TASK6_VIRTUAL_SUCCESSOR_SCC_ORACLE|rawVirtualSccSizeDistribution|tuples:2|number,number
TASK6_VIRTUAL_SUCCESSOR_SCC_ORACLE|requirements|items|string
TASK6_SAME_ACTION_REENTRY_ORACLE|requirements|items|string
TASK6_REACHABILITY_CONTRACT|deliveryRoots|items|string
TASK6_REACHABILITY_CONTRACT|externalProducerRoots|items|string
TASK6_REACHABILITY_CONTRACT|externalTargetOnlyAllowlist|items|string
TASK6_REACHABILITY_CONTRACT|roots|items|string
TASK6_REACHABILITY_CONTRACT|unreachableTask6OwnedAllowlist|items|string
TASK6_REACHABILITY_CONTRACT|zeroTask6IndegreeAllowlist|items|string
TASK6_SCC_ORACLE|declaredGraphBackedgesPerRawSccDistribution|tuples:2|number,number
TASK6_SCC_ORACLE|graphBackedgeIds|items|string
TASK6_SCC_ORACLE|rawSccSizeDistribution|tuples:2|number,number
TASK6_SCC_ORACLE|requirements|items|string
TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_MAP||tuple:4|string,string,string,string
TASK6_BRIDGE_CLOSED_PROJECTION_DESCRIPTORS||object|machine:string,projectionKind:string,phaseIndex:number,cause:string,resolutionKind:string
`));

export const TASK6_CONTRACT_SHAPE_REGISTRY = Object.freeze({
  ...TASK6_TUPLE_CONTRACT_SCHEMA,
  ...Object.fromEntries([...TASK6_STRING_LIST_CONTRACT_KEYS].map((key) => [
    key,
    { kind: "string-list" },
  ])),
  ...TASK6_OBJECT_ROW_CONTRACT_SCHEMA,
  ...TASK6_OBJECT_CONTRACT_SCHEMA,
  ...TASK6_RECORD_CONTRACT_SCHEMA,
});

const plainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function task6ValueKind(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (plainObject(value)) return "object";
  if (typeof value === "number" && Number.isFinite(value)) return "number";
  return typeof value;
}

function task6KindAllowed(value, kinds) {
  return kinds.split("/").includes(task6ValueKind(value));
}

function task6ShapeFinding(path, expected) {
  return issue(
    "TASK6_VALIDATOR_INPUT_MALFORMED",
    `${path} must be ${expected}`,
  );
}

function validateTask6NestedArray(value, schema, path) {
  if (schema.kind === "items") {
    const invalidIndex = value.findIndex(
      (member) => !task6KindAllowed(member, schema.kinds),
    );
    return invalidIndex < 0
      ? null
      : task6ShapeFinding(`${path}[${invalidIndex}]`, schema.kinds);
  }
  for (let index = 0; index < value.length; index += 1) {
    const member = value[index];
    const memberPath = `${path}[${index}]`;
    if (!Array.isArray(member)) {
      return task6ShapeFinding(memberPath, "an array");
    }
    if (!schema.lengths.includes(member.length)) {
      return task6ShapeFinding(
        memberPath,
        `a tuple of length ${schema.lengths.join(" or ")}`,
      );
    }
    for (let position = 0; position < member.length; position += 1) {
      if (!task6KindAllowed(member[position], schema.positions[position])) {
        return task6ShapeFinding(
          `${memberPath}[${position}]`,
          schema.positions[position],
        );
      }
    }
  }
  return null;
}

function validateTask6ObjectFields(value, schema, path) {
  for (const [field, { optional, kinds }] of Object.entries(schema.fields)) {
    if (!(field in value)) {
      if (optional) continue;
      return task6ShapeFinding(`${path}.${field}`, kinds);
    }
    if (!task6KindAllowed(value[field], kinds)) {
      return task6ShapeFinding(`${path}.${field}`, kinds);
    }
  }
  return null;
}

function validateTask6NestedValue(value, schema, path) {
  if (schema.kind === "items" || schema.kind === "tuples") {
    if (!Array.isArray(value)) return task6ShapeFinding(path, "an array");
    return validateTask6NestedArray(value, schema, path);
  }
  if (schema.kind === "tuple") {
    if (!Array.isArray(value)) return task6ShapeFinding(path, "an array");
    if (!schema.lengths.includes(value.length)) {
      return task6ShapeFinding(
        path,
        `a tuple of length ${schema.lengths.join(" or ")}`,
      );
    }
    for (let position = 0; position < value.length; position += 1) {
      if (!task6KindAllowed(value[position], schema.positions[position])) {
        return task6ShapeFinding(
          `${path}[${position}]`,
          schema.positions[position],
        );
      }
    }
    return null;
  }
  if (schema.kind === "object-fields") {
    if (!plainObject(value)) return task6ShapeFinding(path, "an object");
    return validateTask6ObjectFields(value, schema, path);
  }
  throw new Error(`Task6 unsupported nested shape ${schema.kind}`);
}

function task6NestedRoots(value, schema, path) {
  if (schema.kind === "tuple-rows" || schema.kind === "object-rows") {
    return value.map((row, index) => ({ value: row, path: `${path}[${index}]` }));
  }
  if (schema.kind === "record") {
    return Object.entries(value).map(([recordKey, member]) => ({
      value: member,
      path: `${path}.${recordKey}`,
    }));
  }
  return [{ value, path }];
}

function validateTask6NestedContractShapes(key, value, schema, path) {
  const descriptors = TASK6_NESTED_CONTRACT_SCHEMA.filter(
    (descriptor) => descriptor.key === key,
  );
  for (const root of task6NestedRoots(value, schema, path)) {
    for (const descriptor of descriptors) {
      let member = root.value;
      let memberPath = root.path;
      let missing = false;
      for (const part of descriptor.path) {
        if (member === null || member === undefined || !(part in Object(member))) {
          missing = true;
          break;
        }
        member = member[part];
        memberPath += typeof part === "number" ? `[${part}]` : `.${part}`;
      }
      // Optional object-row branches are absent on rows of the other union arm.
      if (missing) continue;
      const finding = validateTask6NestedValue(
        member,
        descriptor.shape,
        memberPath,
      );
      if (finding) return finding;
    }
  }
  return null;
}

export function validateTask6ContractShape(key, value) {
  const path = `manifest.task6Oracle.contracts.${key}`;
  const schema = TASK6_CONTRACT_SHAPE_REGISTRY[key];
  if (!schema) {
    throw new Error(`Task6 contract shape registry missing ${key}`);
  }
  if (schema.kind === "string-list") {
    const invalidIndex = value.findIndex((member) => typeof member !== "string");
    return invalidIndex < 0
      ? null
      : task6ShapeFinding(`${path}[${invalidIndex}]`, "string");
  }
  if (schema.kind === "tuple-rows") {
    for (let index = 0; index < value.length; index += 1) {
      const row = value[index];
      const rowPath = `${path}[${index}]`;
      if (!Array.isArray(row)) return task6ShapeFinding(rowPath, "an array");
      if (!schema.lengths.includes(row.length)) {
        return task6ShapeFinding(
          rowPath,
          `a tuple of length ${schema.lengths.join(" or ")}`,
        );
      }
      for (let position = 0; position < row.length; position += 1) {
        if (!task6KindAllowed(row[position], schema.positions[position])) {
          return task6ShapeFinding(
            `${rowPath}[${position}]`,
            schema.positions[position],
          );
        }
        if (Array.isArray(row[position])) {
          const nestedSchema = TASK6_NESTED_ARRAY_SCHEMA[`${key}:${position}`];
          if (nestedSchema) {
            const nestedFinding = validateTask6NestedArray(
              row[position],
              nestedSchema,
              `${rowPath}[${position}]`,
            );
            if (nestedFinding) return nestedFinding;
          }
        }
      }
    }
    return validateTask6NestedContractShapes(key, value, schema, path);
  }
  if (schema.kind === "object-rows") {
    for (let index = 0; index < value.length; index += 1) {
      const row = value[index];
      const rowPath = `${path}[${index}]`;
      if (!plainObject(row)) return task6ShapeFinding(rowPath, "an object");
      const finding = validateTask6ObjectFields(row, schema, rowPath);
      if (finding) return finding;
    }
    return validateTask6NestedContractShapes(key, value, schema, path);
  }
  if (schema.kind === "object") {
    return validateTask6ObjectFields(value, schema, path) ??
      validateTask6NestedContractShapes(key, value, schema, path);
  }
  if (schema.kind === "record") {
    if (Object.keys(value).length < schema.minimumKeys) {
      return task6ShapeFinding(
        path,
        `an object with at least ${schema.minimumKeys} keys`,
      );
    }
    const invalidEntry = Object.entries(value).find(
      ([, member]) => !task6KindAllowed(member, schema.valueKinds),
    );
    const finding = invalidEntry
      ? task6ShapeFinding(`${path}.${invalidEntry[0]}`, schema.valueKinds)
      : null;
    return finding ?? validateTask6NestedContractShapes(key, value, schema, path);
  }
  throw new Error(`Task6 unsupported contract shape ${key}:${schema.kind}`);
}

export function algorithmManifestMalformedInputFinding(manifest) {
  if (!plainObject(manifest)) {
    return issue(
      "VALIDATOR_MANIFEST_INPUT_MALFORMED",
      "manifest must be an object",
    );
  }
  for (const key of [
    "entries",
    "passiveDeadEnds",
    "canonicalMutationNodes",
    "decisions",
    "loops",
  ]) {
    if (!Array.isArray(manifest[key])) {
      return issue(
        "VALIDATOR_MANIFEST_INPUT_MALFORMED",
        `manifest.${key} must be an array`,
      );
    }
  }
  if (!plainObject(manifest.requiredJoins)) {
    return issue(
      "VALIDATOR_MANIFEST_INPUT_MALFORMED",
      "manifest.requiredJoins must be an object",
    );
  }
  if (typeof manifest.terminalOwner !== "string") {
    return issue(
      "VALIDATOR_MANIFEST_INPUT_MALFORMED",
      "manifest.terminalOwner must be a string",
    );
  }
  const invalidDecision = manifest.decisions.some(
    (decision) => !plainObject(decision) || !Array.isArray(decision.guards),
  );
  if (invalidDecision) {
    return issue(
      "VALIDATOR_MANIFEST_INPUT_MALFORMED",
      "manifest.decisions members must contain a guards array",
    );
  }
  if (manifest.loops.some((loop) => !plainObject(loop))) {
    return issue(
      "VALIDATOR_MANIFEST_INPUT_MALFORMED",
      "manifest.loops members must be objects",
    );
  }
  if (manifest.asyncRouter !== undefined) {
    if (!plainObject(manifest.asyncRouter)) {
      return issue(
        "VALIDATOR_MANIFEST_INPUT_MALFORMED",
        "manifest.asyncRouter must be an object",
      );
    }
    for (const key of ["entries", "branches"]) {
      if (!Array.isArray(manifest.asyncRouter[key])) {
        return issue(
          "VALIDATOR_MANIFEST_INPUT_MALFORMED",
          `manifest.asyncRouter.${key} must be an array`,
        );
      }
    }
  }
  return null;
}

export function task6MalformedInputFinding(scene, graph, manifest) {
  if (!scene || typeof scene !== "object" || !Array.isArray(scene.elements)) {
    return issue(
      "TASK6_VALIDATOR_INPUT_MALFORMED",
      "scene.elements must be an array",
    );
  }
  if (
    !graph ||
    !(graph.nodes instanceof Map) ||
    !(graph.outgoing instanceof Map) ||
    !Array.isArray(graph.edges)
  ) {
    return issue(
      "TASK6_VALIDATOR_INPUT_MALFORMED",
      "graph must contain nodes, outgoing, and edges",
    );
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return issue(
      "TASK6_VALIDATOR_INPUT_MALFORMED",
      "manifest must be an object",
    );
  }
  const task6Oracle = manifest.task6Oracle;
  if (!plainObject(task6Oracle)) {
    return issue(
      "TASK6_VALIDATOR_INPUT_MALFORMED",
      "manifest.task6Oracle must be an object",
    );
  }
  if (!plainObject(task6Oracle.contracts)) {
    return issue(
      "TASK6_VALIDATOR_INPUT_MALFORMED",
      "manifest.task6Oracle.contracts must be an object",
    );
  }
  if (!Array.isArray(task6Oracle.contracts.TASK6_DECISION_CONTRACTS)) {
    return issue(
      "TASK6_VALIDATOR_INPUT_MALFORMED",
      "manifest.task6Oracle.contracts.TASK6_DECISION_CONTRACTS must be an array",
    );
  }
  for (const key of Object.keys(TASK6_NAMED_CONTRACT_SHA256)) {
    // Absence is a semantic oracle violation with stable, contract-specific
    // diagnostics; the shape boundary only decodes values that are present.
    if (!(key in task6Oracle.contracts)) continue;
    const contractSchema = TASK6_CONTRACT_SHAPE_REGISTRY[key];
    const expectedObject = ["object", "record"].includes(contractSchema.kind);
    const value = task6Oracle.contracts[key];
    if (expectedObject ? !plainObject(value) : !Array.isArray(value)) {
      return issue(
        "TASK6_VALIDATOR_INPUT_MALFORMED",
        `manifest.task6Oracle.contracts.${key} must be ${
          expectedObject ? "an object" : "an array"
        }`,
      );
    }
    const shapeFinding = validateTask6ContractShape(key, value);
    if (shapeFinding) return shapeFinding;
  }
  for (const key of [
    "domainDecisionContracts",
    "consumerDecisionContracts",
    "mutationFamilies",
  ]) {
    if (!Array.isArray(task6Oracle[key])) {
      return issue(
        "TASK6_VALIDATOR_INPUT_MALFORMED",
        `manifest.task6Oracle.${key} must be an array`,
      );
    }
  }
  if (!plainObject(task6Oracle.sceneContract)) {
    return issue(
      "TASK6_VALIDATOR_INPUT_MALFORMED",
      "manifest.task6Oracle.sceneContract must be an object",
    );
  }
  return null;
}
