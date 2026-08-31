import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as candidatePublicApi from '../../../src/operations/candidate';

const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../',
);
const WORKSPACE_SRC = join(REPO_ROOT, 'packages/workspace/src');
const COMMIT_SOURCE_PATH = join(
  WORKSPACE_SRC,
  'operations/candidate/commitAcceptedCandidate.ts',
);
const PUBLIC_BARREL_PATH = join(WORKSPACE_SRC, 'operations/candidate/index.ts');

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

function walkTypeScript(dir: string, output: string[]): void {
  for (const name of readdirSync(dir)) {
    if (
      name === 'node_modules' ||
      name === 'dist' ||
      name === 'build' ||
      name === '__tests__'
    ) {
      continue;
    }
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) walkTypeScript(path, output);
    else if (/\.(ts|tsx)$/.test(name)) output.push(path);
  }
}

function relativePath(path: string): string {
  return relative(REPO_ROOT, path).split('\\').join('/');
}

function filesContaining(
  roots: readonly string[],
  pattern: RegExp,
): readonly string[] {
  const files: string[] = [];
  for (const root of roots) walkTypeScript(root, files);
  return files
    .filter((path) => pattern.test(read(path)))
    .map(relativePath)
    .sort();
}

describe('candidate commit architecture', () => {
  it('exposes the legacy boundary and sole v0.2 atomic mutation boundary', () => {
    expect(candidatePublicApi.applyCandidateOperations).toBeTypeOf('function');
    expect(candidatePublicApi.commitAcceptedCandidate).toBeTypeOf('function');
    expect(candidatePublicApi.commitDesignAgentTransaction).toBeTypeOf(
      'function',
    );
    expect(candidatePublicApi.readDesignAgentCommitReceipt).toBeTypeOf(
      'function',
    );
    expect(candidatePublicApi.inspectRawWorkspaceUpdateProtection).toBeTypeOf(
      'function',
    );
    expect(candidatePublicApi).not.toHaveProperty(
      'prepareCandidateOperationExecution',
    );
    expect(candidatePublicApi).not.toHaveProperty(
      'executePreparedCandidateOperations',
    );
    expect(candidatePublicApi).not.toHaveProperty(
      'commitAcceptedCandidateForTesting',
    );
    expect(candidatePublicApi).not.toHaveProperty(
      'commitDesignAgentTransactionForTesting',
    );
    expect(candidatePublicApi).not.toHaveProperty(
      'prepareAcceptedCandidateCommit',
    );
    expect(candidatePublicApi).not.toHaveProperty(
      'executePreparedAcceptedCandidateCommit',
    );
    expect(candidatePublicApi).not.toHaveProperty('candidateCommitLedgerFor');
    expect(candidatePublicApi).not.toHaveProperty('designAgentCommitLedgerFor');
  });

  it('delegates mutation semantics to the shared P4a executor', () => {
    const source = read(COMMIT_SOURCE_PATH);
    expect(source).toMatch(/prepareCandidateOperationExecution\(/);
    expect(source).toMatch(/executePreparedCandidateOperations\(/);
    expect(source).not.toMatch(
      /\.sceneGraph\.(addNode|removeNode|moveNode|updateNode|updateComponent)\(/,
    );
  });

  it('keeps ledger root ownership confined and allows only authoritative receipt consumers', () => {
    expect(filesContaining([WORKSPACE_SRC], /\bCANDIDATE_COMMITS\b/)).toEqual([
      'packages/workspace/src/doc/workspaceRoots.ts',
      'packages/workspace/src/operations/candidate/candidateCommitLedger.ts',
    ]);
    expect(
      filesContaining([WORKSPACE_SRC], /\bcandidateCommitLedgerFor\b/),
    ).toEqual([
      'packages/workspace/src/operations/candidate/candidateCommitLedger.ts',
      'packages/workspace/src/operations/candidate/commitAcceptedCandidate.ts',
      'packages/workspace/src/operations/candidate/postInsertEditCapture.ts',
    ]);
    expect(
      filesContaining([WORKSPACE_SRC], /\bDESIGN_AGENT_COMMITS\b/),
    ).toEqual([
      'packages/workspace/src/doc/workspaceRoots.ts',
      'packages/workspace/src/operations/candidate/designAgentCommitLedger.ts',
    ]);
    expect(
      filesContaining([WORKSPACE_SRC], /\bdesignAgentCommitLedgerFor\b/),
    ).toEqual([
      'packages/workspace/src/operations/candidate/commitDesignAgentTransaction.ts',
      'packages/workspace/src/operations/candidate/designAgentCommitLedger.ts',
    ]);
  });

  it('keeps candidateCommits outside the WorkspaceDoc Undo scope', () => {
    const source = read(join(WORKSPACE_SRC, 'doc/WorkspaceDoc.ts'));
    const scopeBlock = source.match(
      /const scope:[\s\S]*?this\._undo = new Undo\(scope, this\);/,
    );
    expect(scopeBlock?.[0]).toBeDefined();
    expect(scopeBlock?.[0]).not.toMatch(
      /candidateCommits|CANDIDATE_COMMITS|designAgentCommits|DESIGN_AGENT_COMMITS/,
    );
  });

  it('allows only the P4c authoritative workspace adapter to call the commit boundary', () => {
    const roots = [
      join(REPO_ROOT, 'apps'),
      join(REPO_ROOT, 'packages/client'),
      join(REPO_ROOT, 'packages/server'),
    ];
    expect(filesContaining(roots, /\bcommitAcceptedCandidate\b/)).toEqual([
      'apps/server/src/features/frontier-run/adapters/outbound/workspace-candidate-commit.adapter.ts',
    ]);
  });

  it('does not re-export the direct-module test seam', () => {
    const barrel = read(PUBLIC_BARREL_PATH);
    expect(barrel).not.toContain('commitAcceptedCandidateForTesting');
    expect(barrel).not.toContain('commitDesignAgentTransactionForTesting');
    expect(candidatePublicApi.commitAcceptedCandidate).toHaveLength(1);
    expect(candidatePublicApi.commitDesignAgentTransaction).toHaveLength(1);
  });
});
