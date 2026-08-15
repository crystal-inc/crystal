/**
 * Cold-start seeding for a workspace document: writes meta + a default page,
 * but ONLY when the doc is empty. Split out of
 * `WorkspaceDoc` so the lifecycle root stays a thin composition layer.
 */

import * as Y from 'yjs';
import { transact, indexAfter, type LocalOrigin } from '@repo/engine/scene';
import {
  NODES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
} from '@repo/engine/scene';
import { initializeFreshPluginDataRoot } from '../plugin-data/PluginDataStore';
import { CURRENT_WORKSPACE_SCHEMA_VERSION } from './workspaceSchema';
import { PAGE_EMPTY_CANVAS_INTRO_PENDING } from './pageKeys';
import {
  META_BASE_FONT_SIZE,
  META_CREATED_AT,
  META_STORE_VERSION,
  META_UPDATED_AT,
  META_WORKSPACE_ID,
  META_WORKSPACE_NAME,
  type WorkspaceRoots,
} from './workspaceRoots';

/**
 * Writes use a dedicated bootstrap origin so `Y.UndoManager` (whose tracked
 * origin is the `WorkspaceDoc` instance) skips them — the user's first undo
 * can't revert seeding.
 */
const BOOTSTRAP_ORIGIN: LocalOrigin = { kind: 'bootstrap' };

export interface SeedFreshWorkspaceParams {
  ydoc: Y.Doc;
  roots: WorkspaceRoots;
  workspaceId: string;
  workspaceName: string;
}

/**
 * Seed meta + a default page if (and only if) the doc is empty. Token Sets are
 * created only by an explicit Set action or atomically with the first Token.
 */
export function seedFreshWorkspace(params: SeedFreshWorkspaceParams): void {
  const { ydoc, roots, workspaceId, workspaceName } = params;
  if (roots.meta.size > 0 || roots.pages.size > 0) return;
  const pageId = `page-${crypto.randomUUID()}`;
  transact(ydoc, BOOTSTRAP_ORIGIN, () => {
    roots.meta.set(META_WORKSPACE_ID, workspaceId);
    roots.meta.set(META_WORKSPACE_NAME, workspaceName);
    roots.meta.set(META_CREATED_AT, Date.now());
    roots.meta.set(META_UPDATED_AT, Date.now());
    roots.meta.set(META_STORE_VERSION, CURRENT_WORKSPACE_SCHEMA_VERSION);
    roots.meta.set(META_BASE_FONT_SIZE, 16);
    initializeFreshPluginDataRoot(roots.pluginData);
    const yPage = new Y.Map<unknown>();
    yPage.set(SYS_ID, pageId);
    yPage.set(SYS_NAME, 'Page 1');
    yPage.set(SYS_INDEX, indexAfter(null));
    yPage.set(SYS_VERSION, 1);
    yPage.set(PAGE_EMPTY_CANVAS_INTRO_PENDING, true);
    yPage.set(NODES, new Y.Map<Y.Map<unknown>>());
    roots.pages.set(pageId, yPage);
  });
}
