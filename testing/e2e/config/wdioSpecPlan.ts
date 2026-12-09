import type { AutomationProfile } from '../harness/core/runtime/automationProfile.ts';
import type { E2ETarget } from '../harness/core/runtime/target.ts';
import { discoverSpecs } from './specCatalog.ts';
import {
  e2eSpec,
  executionForSpec,
  isSpecProfileEligible,
  type WdioSuiteSpecs,
} from './suites.ts';

export const WDIO_SPEC_PLAN_ENV = 'CRYSTAL_E2E_SPEC_PLAN';

interface WdioSpecPlanInput {
  readonly target: Readonly<E2ETarget>;
  readonly automationProfile: Readonly<AutomationProfile>;
  readonly specs: WdioSuiteSpecs;
}

interface WdioSpecPlanContext {
  readonly target: Readonly<E2ETarget>;
  readonly automationProfile: Readonly<AutomationProfile>;
}

function fail(reason: string): never {
  throw new Error(`Invalid WDIO spec plan: ${reason}`);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateEnvelope(value: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) fail('the envelope must be an object');
  const expectedKeys = ['automationProfileId', 'specs', 'targetId', 'version'];
  const actualKeys = Object.keys(value).sort();
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, index) => key !== expectedKeys[index])
  ) {
    fail(`expected exactly ${expectedKeys.join(', ')}`);
  }
  if (value.version !== 1) fail('version must be 1');
  if (typeof value.targetId !== 'string') {
    fail('targetId must be a string');
  }
  if (typeof value.automationProfileId !== 'string') {
    fail('automationProfileId must be a string');
  }
  return value;
}

function cloneAndValidateSpecs(
  value: unknown,
  { target, automationProfile }: WdioSpecPlanContext,
): WdioSuiteSpecs {
  if (!Array.isArray(value) || value.length === 0) {
    fail('specs must be a non-empty array');
  }

  const canonicalSpecs = new Map(
    discoverSpecs().map((relativePath) => [
      e2eSpec(relativePath),
      relativePath,
    ]),
  );
  const seen = new Set<string>();
  const specs: WdioSuiteSpecs = [];
  let resettableGroups = 0;

  const validateSpec = (candidate: unknown): string => {
    if (typeof candidate !== 'string') {
      fail('every spec must be a string');
    }
    const relativePath = canonicalSpecs.get(candidate);
    if (relativePath === undefined) {
      fail(
        `spec ${JSON.stringify(candidate)} is not a canonical discovered file`,
      );
    }
    if (seen.has(candidate)) {
      fail(`duplicate spec ${JSON.stringify(candidate)}`);
    }
    if (!isSpecProfileEligible(target, automationProfile, relativePath)) {
      fail(
        `spec ${JSON.stringify(relativePath)} is ineligible for automation profile ${JSON.stringify(automationProfile.id)}`,
      );
    }
    seen.add(candidate);
    return candidate;
  };

  for (const entry of value) {
    if (Array.isArray(entry)) {
      resettableGroups += 1;
      if (resettableGroups > 1) {
        fail('resettable specs must use exactly one shared group');
      }
      if (entry.length === 0) {
        fail('a resettable group cannot be empty');
      }
      const group = entry.map((candidate) => {
        const spec = validateSpec(candidate);
        const relativePath = canonicalSpecs.get(spec);
        if (
          relativePath === undefined ||
          executionForSpec(relativePath) !== 'resettable'
        ) {
          fail(
            `isolated spec ${JSON.stringify(spec)} cannot appear in a resettable group`,
          );
        }
        return spec;
      });
      specs.push(group);
      continue;
    }

    const spec = validateSpec(entry);
    const relativePath = canonicalSpecs.get(spec);
    if (
      relativePath === undefined ||
      executionForSpec(relativePath) !== 'isolated'
    ) {
      fail(
        `resettable spec ${JSON.stringify(spec)} must appear in the shared group`,
      );
    }
    specs.push(spec);
  }

  return specs;
}

export function serializeWdioSpecPlan({
  target,
  automationProfile,
  specs,
}: WdioSpecPlanInput): string {
  return JSON.stringify({
    version: 1,
    targetId: target.id,
    automationProfileId: automationProfile.id,
    specs,
  });
}

export function parseWdioSpecPlan(
  serialized: string,
  context: WdioSpecPlanContext,
): WdioSuiteSpecs {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    fail('the value is not valid JSON');
  }

  const envelope = validateEnvelope(parsed);
  if (envelope.targetId !== context.target.id) {
    fail(
      `target ${JSON.stringify(envelope.targetId)} does not match ${JSON.stringify(context.target.id)}`,
    );
  }
  if (envelope.automationProfileId !== context.automationProfile.id) {
    fail(
      `automation profile ${JSON.stringify(envelope.automationProfileId)} does not match ${JSON.stringify(context.automationProfile.id)}`,
    );
  }
  return cloneAndValidateSpecs(envelope.specs, context);
}
