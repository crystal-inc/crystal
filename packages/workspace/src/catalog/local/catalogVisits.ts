import * as Y from 'yjs';
import { decodeWorkspaceVisit, encodeWorkspaceVisit } from '../catalogCodec';
import { workspaceVisitKey } from '../catalogKeys';
import { RECORD, readRecord } from './catalogRecords';
import type { UserId, WorkspaceId, WorkspaceVisit } from '../types';

const VISIT_EVENTS = 'events';
const VISIT_RECONCILE_ORIGIN = Symbol('workspace-catalog-visit-reconcile');

export function recordVisit(
  ydoc: Y.Doc,
  origin: unknown,
  visits: Y.Map<Y.Map<unknown>>,
  visitMaxima: Map<string, WorkspaceVisit>,
  workspaceId: WorkspaceId,
  userId: UserId,
  at: number,
  assertCanCommit: () => void,
): void {
  const visit = { workspaceId, userId, lastOpenedAt: at };
  const key = workspaceVisitKey(userId, workspaceId);
  const yVisit = visits.get(key);
  if (yVisit && readVisitRegister(yVisit).lastOpenedAt >= at) return;
  assertCanCommit();
  visitMaxima.set(key, visit);

  ydoc.transact(() => {
    if (yVisit) {
      const events = readVisitEvents(yVisit);
      events.set(String(at), at);
      compactVisitEvents(events, at);
    } else {
      visits.set(key, createVisitRegister(visit));
    }
  }, origin);
}

export function createVisitRegister(visit: WorkspaceVisit): Y.Map<unknown> {
  const yVisit = new Y.Map<unknown>();
  const events = new Y.Map<number>();
  events.set(String(visit.lastOpenedAt), visit.lastOpenedAt);
  yVisit.set(RECORD, encodeWorkspaceVisit(visit));
  yVisit.set(VISIT_EVENTS, events);
  return yVisit;
}

export function readVisitRegister(yVisit: Y.Map<unknown>): WorkspaceVisit {
  const record = decodeWorkspaceVisit(readRecord(yVisit));
  let lastOpenedAt = -1;
  for (const at of readVisitEvents(yVisit).values()) {
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) {
      throw new Error('Invalid workspace visit timestamp');
    }
    if (at > lastOpenedAt) lastOpenedAt = at;
  }
  if (lastOpenedAt < 0) throw new Error('Workspace visit register is empty');
  return { ...record, lastOpenedAt };
}

export function createVisitReconciler(
  ydoc: Y.Doc,
  visits: Y.Map<Y.Map<unknown>>,
  visitMaxima: Map<string, WorkspaceVisit>,
  remoteSyncOrigin: unknown,
): (transaction: Y.Transaction) => void {
  return (transaction) => {
    if (transaction.origin !== remoteSyncOrigin) return;
    for (const [key, localMaximum] of visitMaxima) {
      const current = visits.get(key);
      if (!current) continue;
      mergeVisitIntoRegister(ydoc, current, localMaximum);
      visitMaxima.set(key, readVisitRegister(current));
    }
  };
}

function readVisitEvents(yVisit: Y.Map<unknown>): Y.Map<number> {
  const events = yVisit.get(VISIT_EVENTS);
  if (!(events instanceof Y.Map)) {
    throw new Error('Invalid workspace visit max register');
  }
  return events as Y.Map<number>;
}

function mergeVisitIntoRegister(
  ydoc: Y.Doc,
  target: Y.Map<unknown>,
  candidate: WorkspaceVisit,
): void {
  const targetVisit = readVisitRegister(target);
  if (
    targetVisit.userId !== candidate.userId ||
    targetVisit.workspaceId !== candidate.workspaceId
  ) {
    throw new Error('Conflicting workspace visit register identities');
  }
  if (candidate.lastOpenedAt <= targetVisit.lastOpenedAt) return;
  ydoc.transact(() => {
    const events = readVisitEvents(target);
    events.set(String(candidate.lastOpenedAt), candidate.lastOpenedAt);
    compactVisitEvents(events, candidate.lastOpenedAt);
  }, VISIT_RECONCILE_ORIGIN);
}

function compactVisitEvents(events: Y.Map<number>, maximum: number): void {
  for (const [key, at] of events) {
    if (at < maximum) events.delete(key);
  }
}
