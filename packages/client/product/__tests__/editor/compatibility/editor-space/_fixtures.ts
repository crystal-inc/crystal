import { z } from 'zod';

/**
 * Released 1.0.0 `editorSpace:<owner>` payloads and reader.
 *
 * Provenance: testing/compatibility/releases/1.0.0/release.json records source
 * commit fb96bb468, which is not in this history; commit 435454e3c matches every
 * recorded `sourceTrees` hash, and its
 * `packages/client/product/src/features/editor/core/storage/editorSpaceStorage.ts`
 * is the writer and reader below. Payloads are literal and frozen: do not build
 * them from current factories.
 */

/** Main's saved camera and selection, as `captureCanvasViewSnapshot` wrote it. */
export const MAIN_VIEW_STATE = {
  workspaceId: 'ws-local',
  pageId: 'page-1',
  camera: { x: -120, y: 48, scale: 0.75 },
  selection: { targets: [{ kind: 'node', nodeId: 'node-1' }] },
};

/** A Space beside Main: a canvas tab, a Browser tab and the tools pane, split. */
export const SPACE_WITH_PANES_V1 = {
  version: 1,
  panes: [
    {
      id: 'side',
      hidden: false,
      activeViewId: 'view-browser',
      anchor: 'page-1',
      tabs: [
        {
          descriptor: {
            viewId: 'view-canvas',
            paneId: 'side',
            resource: {
              kind: 'canvas',
              key: 'ws-local:page-2',
              workspaceId: 'ws-local',
              pageId: 'page-2',
            },
          },
          title: 'Docs',
          viewState: { pageId: 'page-2', snapshot: null },
        },
        {
          descriptor: {
            viewId: 'view-browser',
            paneId: 'side',
            resource: { kind: 'browser', key: 'view-browser' },
          },
          title: 'example.com',
          viewState: { url: 'https://example.com/', workspaceId: 'ws-local' },
        },
      ],
    },
    {
      id: 'tools',
      hidden: true,
      activeViewId: 'view-tools',
      tabs: [
        {
          descriptor: {
            viewId: 'view-tools',
            paneId: 'tools',
            resource: { kind: 'tools', key: 'view-tools' },
          },
          viewState: null,
        },
      ],
    },
  ],
  layout: {
    shares: { main: 0.6, side: 0.4 },
    maximizedPaneId: null,
    panelSpaceSplits: { 'split-1': { left: 0.5 } },
  },
  mainViews: [
    { key: 'ws-local', viewState: MAIN_VIEW_STATE },
    { key: 'ws-hosted', viewState: null },
  ],
};

const id = z.string().min(1);
const splitShare = z.number().finite().gt(0).lt(1).optional();
// 1.0.0 ran Zod 3, where an `unknown` field also accepts a missing key.
const releasedUnknown = z.unknown().optional();

/**
 * The 1.0.0 reader's envelope schema, frozen. Its canvas origin check
 * (`parseStoredWorkspaceRef`) is left out: a current envelope has no panes.
 */
export const releasedEditorSpaceReader = z
  .object({
    version: z.literal(1),
    panes: z.array(
      z.object({
        id,
        hidden: z.boolean(),
        activeViewId: id.nullable(),
        anchor: id.nullable().optional(),
        tabs: z.array(
          z.object({
            descriptor: z.object({
              viewId: id,
              paneId: id,
              resource: z.object({ kind: id, key: id }).passthrough(),
            }),
            title: z.string().optional(),
            viewState: releasedUnknown,
          }),
        ),
      }),
    ),
    layout: z.object({
      shares: z.record(z.string(), z.number().finite().positive().max(1)),
      maximizedPaneId: id.nullable(),
      panelSpaceSplits: z
        .record(id, z.object({ left: splitShare, top: splitShare }))
        .optional(),
    }),
    mainViews: z.array(z.object({ key: id, viewState: releasedUnknown })),
  })
  .superRefine((value, context) => {
    const totalShare = Object.values(value.layout.shares).reduce(
      (total, share) => total + share,
      0,
    );
    if (Math.abs(totalShare - 1) > 1e-9)
      context.addIssue({
        code: 'custom',
        message: 'Layout shares are not a normalized partition',
      });
  });
