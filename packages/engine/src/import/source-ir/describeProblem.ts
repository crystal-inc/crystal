import type { SourceIRProblem } from './validate';

const RESOURCE_NOUN = { nodes: 'layers' } as const;

/**
 * One sentence a person can act on for a validation problem. Every import
 * source reports failures through this, so a rejected file names its cause.
 */
export function describeSourceIRProblem(problem: SourceIRProblem): string {
  switch (problem.kind) {
    case 'malformed-source-ir':
      return `The import data is malformed at ${problem.path}: ${problem.reason}.`;
    case 'resource-limit':
      return `Page ${pageNumber(problem.pageIndex)} has ${count(problem.actual)} ${RESOURCE_NOUN[problem.resource]}; an import page can hold at most ${count(problem.limit)}.`;
    case 'duplicate-node-id':
      return `Page ${pageNumber(problem.pageIndex)} contains layer ${problem.nodeId} more than once.`;
    case 'unknown-parent':
      return `Layer ${problem.nodeId} on page ${pageNumber(problem.pageIndex)} belongs to ${problem.parentId}, which is missing from the file.`;
    case 'parents-out-of-order':
      return `Layer ${problem.nodeId} on page ${pageNumber(problem.pageIndex)} appears before its parent ${problem.parentId}.`;
    case 'dangling-root':
      return `Top-level layer ${problem.nodeId} is missing from page ${pageNumber(problem.pageIndex)}.`;
    case 'root-not-root':
      return `Top-level layer ${problem.nodeId} on page ${pageNumber(problem.pageIndex)} still belongs to ${problem.parentId}.`;
    case 'missing-asset':
      return `Layer ${problem.nodeId} on page ${pageNumber(problem.pageIndex)} uses an image (${problem.via}) that is missing from the file.`;
    case 'illegal-parenting':
      return `Layer ${problem.childId} on page ${pageNumber(problem.pageIndex)} cannot be placed inside ${problem.parentId}.`;
    case 'invalid-node':
      return `Layer ${problem.nodeId} on page ${pageNumber(problem.pageIndex)} is invalid: ${problem.reason}.`;
  }
}

function pageNumber(pageIndex: number): number {
  return pageIndex + 1;
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}
