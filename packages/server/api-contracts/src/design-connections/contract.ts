import { oc } from '@orpc/contract';
import { z } from 'zod';

/** The design tools an account can be connected to, to import its files. */
export const DesignToolSchema = z.enum(['figma', 'paper']);
export type DesignTool = z.infer<typeof DesignToolSchema>;

export const DesignConnectionStateSchema = z
  .object({
    /** False while this server has no app set up with the tool. */
    available: z.boolean(),
    connected: z.boolean(),
  })
  .strict();
export type DesignConnectionState = z.infer<typeof DesignConnectionStateSchema>;

/** A file, or a branch of one, as Figma's addresses name it. */
const FigmaFileKeySchema = z.string().regex(/^[A-Za-z0-9]{10,128}$/);
const FigmaNodeIdSchema = z.string().regex(/^I?\d+:\d+(;\d+:\d+)*$/);

/**
 * Reads the connected account's Figma files. Failures carry a code: `DESIGN_TOOL_NOT_CONNECTED`,
 * `DESIGN_FILE_LINK_INVALID`, `DESIGN_FILE_NO_ACCESS`, `DESIGN_FILE_TOO_LARGE`,
 * `DESIGN_TOOL_LIMIT_REACHED` (with `data.retryAfterSeconds` when Figma says it),
 * `DESIGN_IMPORT_BUSY`, `DESIGN_TOOL_UNAVAILABLE`.
 */
const figmaFilesContract = {
  /** What a pasted link leads to. Does not spend the account's file reads. */
  inspect: oc.input(z.object({ link: z.string().max(4096) }).strict()).output(
    z
      .object({
        key: FigmaFileKeySchema,
        /** The one layer the link points at; `null` for the whole file. */
        nodeId: FigmaNodeIdSchema.nullable(),
        name: z.string(),
      })
      .strict(),
  ),
  /** Figma's own JSON of the file, with outlines, as it came. */
  read: oc
    .input(
      z
        .object({
          key: FigmaFileKeySchema,
          nodeId: FigmaNodeIdSchema.nullable(),
        })
        .strict(),
    )
    .output(z.instanceof(Blob)),
  /** The file's pictures by the reference its paints use, each with a ticket to fetch it. */
  images: oc
    .input(z.object({ key: FigmaFileKeySchema }).strict())
    .output(z.object({ images: z.record(z.string(), z.string()) }).strict()),
  image: oc
    .input(z.object({ ticket: z.string().max(8192) }).strict())
    .output(z.instanceof(Blob)),
};

const PaperIdSchema = z.string().min(1).max(512);
const PaperFrameSchema = z
  .object({
    id: PaperIdSchema,
    name: z.string(),
    /** Its box on the page; `null` where Paper does not say, as on pages nobody has open. */
    x: z.number().nullable(),
    y: z.number().nullable(),
    width: z.number().nullable(),
    height: z.number().nullable(),
  })
  .strict();
export type PaperFrame = z.infer<typeof PaperFrameSchema>;

/**
 * Reads the connected account's Paper files one frame at a time, so the app shows how far it is,
 * can stop, and keeps what it has read when the account's own limit in Paper ends. Failures carry
 * the codes of `figmaFilesContract` and `DESIGN_FILE_EDIT_ACCESS_REQUIRED`: Paper answers only
 * accounts that can edit the file.
 */
const paperFilesContract = {
  /** The files of the team the account last used in Paper, latest first. */
  files: oc.output(
    z
      .object({
        files: z.array(
          z
            .object({
              id: PaperIdSchema,
              name: z.string(),
              folder: z.string().nullable(),
              updatedAt: z.string().nullable(),
            })
            .strict(),
        ),
        /** Whether there are files this list leaves out; a link still opens them. */
        more: z.boolean(),
        /** The team's plan in Paper, `free` also where Paper names none. Free has a small limit. */
        plan: z.enum(['free', 'paid']),
      })
      .strict(),
  ),
  /** A file by its id or by a link copied in Paper. */
  open: oc.input(z.object({ file: z.string().max(4096) }).strict()).output(
    z
      .object({
        id: PaperIdSchema,
        name: z.string(),
        tokens: z.array(
          z
            .object({ name: z.string(), type: z.string(), value: z.string() })
            .strict(),
        ),
        pages: z.array(
          z
            .object({
              id: PaperIdSchema,
              name: z.string(),
              /** `null`: ask `page`. */
              frames: z.array(PaperFrameSchema).nullable(),
            })
            .strict(),
        ),
      })
      .strict(),
  ),
  page: oc
    .input(z.object({ id: PaperIdSchema, pageId: PaperIdSchema }).strict())
    .output(
      z
        .object({
          frames: z.array(PaperFrameSchema),
          /** How many more the page has than Paper is willing to name. */
          unlisted: z.number().int().nonnegative(),
        })
        .strict(),
    ),
  /** The code Paper writes for one frame, its components drawn out into layers. */
  frame: oc
    .input(z.object({ id: PaperIdSchema, nodeId: PaperIdSchema }).strict())
    .output(z.object({ jsx: z.string() }).strict()),
};

/**
 * Connecting runs in the user's browser. `start` answers a page of this server that leads to the
 * tool; when the tool lets the user in, that page hands the app a one-time code, which only the
 * holder of the PKCE verifier can finish with, signed in as the account that started.
 */
export const designConnectionsContract = {
  status: oc.output(
    z
      .object({
        figma: DesignConnectionStateSchema,
        paper: DesignConnectionStateSchema,
      })
      .strict(),
  ),
  start: oc
    .input(
      z
        .object({
          tool: DesignToolSchema,
          client: z.enum(['web', 'native']),
          codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        })
        .strict(),
    )
    .output(z.object({ url: z.url().max(2048) }).strict()),
  finish: oc
    .input(
      z
        .object({
          code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
        })
        .strict(),
    )
    .output(z.object({ tool: DesignToolSchema }).strict()),
  disconnect: oc
    .input(z.object({ tool: DesignToolSchema }).strict())
    .output(z.object({ tool: DesignToolSchema }).strict()),
  figma: figmaFilesContract,
  paper: paperFilesContract,
};

/** Where the web app hears the one-time code from the page the tool returned to (same origin). */
export const DESIGN_CONNECTION_CHANNEL = 'crystal-design-connection';
/** `attempt` is the one in the address `start` answered: the tab that started it finishes it. */
export const DesignConnectionMessageSchema = z.object({
  attempt: z.string(),
  code: z.string(),
});
