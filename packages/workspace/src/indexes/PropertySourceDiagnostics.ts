import type { ValueSource } from '@repo/engine/nodes';
import type {
  PropertySourceError,
  TokenPropertyTarget,
} from '@repo/engine/tokens';
import { consumerAddressKey, type ConsumerAddress } from './ValueSourceIndex';

export interface PropertySourceDiagnostic {
  readonly code: PropertySourceError['code'];
  readonly target: TokenPropertyTarget;
  readonly consumerAddress: ConsumerAddress;
  readonly message: string;
}

interface RetainedDiagnostic {
  readonly sourceKey: string;
  readonly diagnostic: PropertySourceDiagnostic;
}

/**
 * Runtime, queryable invalid-binding state. Diagnostics are deliberately not
 * persisted, but a detached source keeps its retained entry so Yjs undo can
 * restore the exact error together with the exact ConsumerAddress.
 */
export class PropertySourceDiagnostics {
  private readonly active = new Map<string, PropertySourceDiagnostic>();
  private readonly retained = new Map<string, RetainedDiagnostic>();
  /** Inputs of the last check of every binding; `null` once it no longer holds. */
  private checkedInputs: string | null = null;

  /**
   * Whether checking every binding against `inputs` would change nothing. A
   * diagnosed binding is always checked again: only its own check clears it.
   */
  holdsFor(inputs: string | null): boolean {
    return (
      inputs !== null && this.active.size === 0 && this.checkedInputs === inputs
    );
  }

  /** Every binding was checked against `inputs`; `null` when they are unknown. */
  markChecked(inputs: string | null): void {
    this.checkedInputs = inputs;
  }

  get(address: ConsumerAddress): PropertySourceDiagnostic | undefined {
    return this.active.get(consumerAddressKey(address));
  }

  getAll(): readonly PropertySourceDiagnostic[] {
    return [...this.active]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, diagnostic]) => diagnostic);
  }

  record(
    address: ConsumerAddress,
    source: ValueSource,
    error: PropertySourceError,
  ): void {
    const key = consumerAddressKey(address);
    const diagnostic: PropertySourceDiagnostic = {
      code: error.code,
      target: error.propertyTarget,
      consumerAddress: address,
      message: error.message,
    };
    this.checkedInputs = null;
    this.active.set(key, diagnostic);
    this.retained.set(key, { sourceKey: valueSourceKey(source), diagnostic });
  }

  resolve(address: ConsumerAddress): void {
    const key = consumerAddressKey(address);
    if (this.active.delete(key)) this.checkedInputs = null;
    this.retained.delete(key);
  }

  /** `key`: the address's `consumerAddressKey`, when the caller holds it. */
  consumerTracked(
    address: ConsumerAddress,
    source: ValueSource,
    key: string = consumerAddressKey(address),
  ): void {
    if (this.retained.size === 0 && this.active.size === 0) return;
    const retained = this.retained.get(key);
    if (retained?.sourceKey === valueSourceKey(source)) {
      this.active.set(key, retained.diagnostic);
      return;
    }
    this.active.delete(key);
    this.retained.delete(key);
  }

  consumerUntracked(address: ConsumerAddress): void {
    this.active.delete(consumerAddressKey(address));
  }

  clear(): void {
    this.checkedInputs = null;
    this.active.clear();
    this.retained.clear();
  }
}

function valueSourceKey(source: ValueSource): string {
  return JSON.stringify(source);
}
