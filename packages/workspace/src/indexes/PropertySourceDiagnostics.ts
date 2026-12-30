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
  /** Token version every binding was last checked at; `null` while unknown. */
  private checkedVersion: number | null = null;
  /** Bindings diagnosed or cleared since that check. */
  private readonly moved = new Map<string, ConsumerAddress>();

  /**
   * The bindings a check has to visit whatever else changed: the diagnosed
   * ones, which only their own check clears, and those whose diagnostic moved
   * since. `null` when no check of every binding holds at `tokenVersion`.
   */
  bindingsToCheck(tokenVersion: number): readonly ConsumerAddress[] | null {
    if (this.checkedVersion !== tokenVersion) return null;
    return [
      ...this.moved.values(),
      ...[...this.active.values()].map(
        ({ consumerAddress }) => consumerAddress,
      ),
    ];
  }

  /** A check began: until `checkFinished` no earlier one counts. */
  checkStarted(): void {
    this.checkedVersion = null;
  }

  /** Every binding now holds what a check at `tokenVersion` finds. */
  checkFinished(tokenVersion: number): void {
    this.checkedVersion = tokenVersion;
    this.moved.clear();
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
    this.moved.set(key, address);
    this.active.set(key, diagnostic);
    this.retained.set(key, { sourceKey: valueSourceKey(source), diagnostic });
  }

  resolve(address: ConsumerAddress): void {
    const key = consumerAddressKey(address);
    if (this.active.delete(key)) this.moved.set(key, address);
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
    this.checkedVersion = null;
    this.moved.clear();
    this.active.clear();
    this.retained.clear();
  }
}

function valueSourceKey(source: ValueSource): string {
  return JSON.stringify(source);
}
