import {
  print,
  restrictToPages,
  type CrystalDocument,
} from '@repo/crystal-format';
import type { Contract } from '@repo/code-link/contract';
import { designState, type DesignState } from '@repo/code-link/design';

/** What a design claims, as the contract reads it: its page, when it names one. */
export function designClaims(
  design: CrystalDocument,
  contract: Contract,
): DesignState {
  const pageId = contract.link?.pageId;
  return designState(
    print(pageId ? restrictToPages(design, [pageId]) : design),
    contract,
  );
}
