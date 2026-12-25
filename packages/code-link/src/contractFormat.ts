// Which contracts this version of the package can hold a project to.

/** Raised whenever what a contract remembers changes its shape or meaning. */
export const CONTRACT_VERSION = 3;

/** A contract this version cannot read; `message` is for the person who has it. */
export class ContractFormatError extends Error {
  override readonly name = 'ContractFormatError';

  constructor(found: string) {
    super(
      `${found}. Link the design and the code again to make a new one: nothing was compared and nothing was written`,
    );
  }
}

/** Throws unless a contract is of this version. */
export function requireFormat(contract: unknown): void {
  const version = (contract as { version?: unknown } | null)?.version;
  if (version !== CONTRACT_VERSION)
    throw new ContractFormatError(
      typeof version === 'number' && version > CONTRACT_VERSION
        ? 'The link between this design and its code was made by a newer version of Crystal'
        : 'The link between this design and its code was made by an older version of Crystal',
    );
}
