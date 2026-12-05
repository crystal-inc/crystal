import { WorkspaceEditDeniedError } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { activityLabelForStatus, type ActivityLabels } from './activityLabels';
import { modelPickerChoices } from './modelPickerChoices';
import { messageForCode } from '@/shared/messageForCode';
import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
  AgentSessionNoticeCode,
  AgentTurnFailureCode,
  AgentUndoTurnResult,
} from '@repo/api-contracts';
import { orpcErrorCode } from '@/shared/api/orpcError';
import type { AgentSubagentStatus } from '@/features/agent/domain/agentTimeline';

/**
 * The AI surface's ONE message catalog and relevance policy.
 *
 * Every warning, error and status line the AI panel shows is decided here —
 * WHICH notices apply right now, how severe each one is, and the words it uses
 * — so no component renders a raw exception, an error code, or a diagnostic
 * that does not affect what the user can do at that moment. Components only
 * lay the resulting {@link AiNotice}s out.
 */

export type AiNoticeSeverity = 'info' | 'warning' | 'error';

/** Display state of a tool call in the unified agent's event timeline. */
export type AgentToolCardStatus = 'running' | 'completed' | 'failed';

/** A follow-up the surface showing the notice can bind to a handler. */
export type AiNoticeAction =
  | 'retry-turn'
  | 'retry-connection'
  | 'reload-models'
  | 'set-up-agents'
  | 'dismiss';

export interface AiNotice {
  /** Stable per cause, so a list can key on it and deduplicate by it. */
  readonly id: string;
  readonly severity: AiNoticeSeverity;
  readonly message: string;
  /** A second, quieter line under the message. */
  readonly detail?: string;
  readonly action?: AiNoticeAction;
}

export const AI_NOTICE_ACTION_LABELS: Readonly<Record<AiNoticeAction, string>> =
  {
    'retry-turn': 'Try again',
    'retry-connection': 'Retry',
    'reload-models': 'Reload',
    'set-up-agents': 'Set up',
    dismiss: 'Dismiss',
  };

type AvailabilityCode = NonNullable<AgentModelSummary['unavailableReason']>;

const AVAILABILITY_MESSAGES: Readonly<Record<AvailabilityCode, string>> = {
  'agent.executable-missing': 'Install this provider’s CLI on this device.',
  'agent.provider-not-authenticated': 'Sign in to this provider’s local CLI.',
  'agent.process-startup-failed': 'Could not start this provider’s local CLI.',
  'agent.unsupported-version': 'Update this provider’s local CLI.',
  'agent.device-required': 'Local AI requires the Crystal macOS app.',
  'agent.device-disconnected': 'Local AI is currently unavailable.',
  'agent.continuation-unavailable':
    'This conversation cannot continue on this device.',
};

/** Why a model (or local AI as a whole) cannot be used. */
export function availabilityMessage(
  code: AvailabilityCode | undefined,
): string {
  return code === undefined
    ? 'This model is currently unavailable.'
    : AVAILABILITY_MESSAGES[code];
}

const DEVICE_CODES: ReadonlySet<AvailabilityCode> = new Set([
  'agent.device-required',
  'agent.device-disconnected',
  'agent.executable-missing',
  'agent.provider-not-authenticated',
  'agent.process-startup-failed',
  'agent.unsupported-version',
]);

/** Whether the model picker should show an "on this device" group at all. */
export function localModelsExpected(
  models: readonly AgentModelSummary[],
  diagnostics: readonly AgentAvailabilityDiagnostic[],
): boolean {
  return (
    models.some((model) => model.executionLocation === 'device') ||
    diagnostics.some((diagnostic) => DEVICE_CODES.has(diagnostic.code))
  );
}

/**
 * The explanatory line for the "on this device" group when it offers nothing
 * to pick — the ONE place a local-AI diagnostic is shown while a Crystal model
 * is in use, because it only matters to someone looking for a local model.
 */
export function localModelsNote(
  models: readonly AgentModelSummary[],
  diagnostics: readonly AgentAvailabilityDiagnostic[],
): string | null {
  const local = models.filter((model) => model.executionLocation === 'device');
  if (modelPickerChoices(local).length > 0) return null;
  const code =
    diagnostics.find((diagnostic) => DEVICE_CODES.has(diagnostic.code))?.code ??
    local.find((model) => model.unavailableReason)?.unavailableReason;
  if (code === 'agent.device-required')
    return 'Available in the Crystal macOS app.';
  return code === undefined ? null : availabilityMessage(code);
}

/**
 * The notice for the model a conversation is bound to — shown only when THAT
 * model cannot run, because only then does it change what the user can do.
 */
export function selectedModelNotice(
  models: readonly AgentModelSummary[],
  selectedModelId: string,
): AiNotice | null {
  if (selectedModelId === '') return null;
  const model = models.find((candidate) => candidate.id === selectedModelId);
  if (!model)
    return {
      id: 'model:missing',
      severity: 'warning',
      message: 'This model is no longer available. Start a new conversation.',
    };
  if (model.availability === 'available') return null;
  return {
    id: `model:${model.unavailableReason ?? 'unavailable'}`,
    severity: 'warning',
    message: `${model.displayName} is unavailable. ${availabilityMessage(
      model.unavailableReason,
    )}`,
  };
}

export type AgentModelCatalogStatus = 'loading' | 'ready' | 'error';

/** Nothing is wrong: no device CLI is installed or signed in yet. */
const NOT_SET_UP: ReadonlySet<AvailabilityCode> = new Set([
  'agent.executable-missing',
  'agent.provider-not-authenticated',
]);

/**
 * The notice for the model catalog as a whole: it failed to load, or it loaded
 * and offers nothing to run. `null` while loading or while anything is usable.
 * A catalog that is empty only because no agent has been set up yet is not a
 * problem: it offers the setup instead of a warning.
 */
export function modelCatalogNotice({
  status,
  models,
  diagnostics,
}: Readonly<{
  status: AgentModelCatalogStatus;
  models: readonly AgentModelSummary[];
  diagnostics: readonly AgentAvailabilityDiagnostic[];
}>): AiNotice | null {
  if (status === 'error')
    return {
      id: 'catalog:error',
      severity: 'error',
      message: 'Could not load AI models.',
      action: 'reload-models',
    };
  if (status !== 'ready') return null;
  if (modelPickerChoices(models).length > 0) return null;
  const reasons = [
    ...diagnostics
      .map((diagnostic) => diagnostic.code)
      .filter((code) => code !== 'agent.device-required'),
    ...models.flatMap((model) =>
      model.unavailableReason ? [model.unavailableReason] : [],
    ),
  ];
  if (reasons.length > 0 && reasons.every((code) => NOT_SET_UP.has(code)))
    return {
      id: 'catalog:set-up',
      severity: 'info',
      message: 'Set up your agents',
      detail: 'Connect Claude or Codex to work with AI on this device.',
      action: 'set-up-agents',
    };
  const reason =
    diagnostics.find(
      (diagnostic) => diagnostic.code !== 'agent.device-required',
    )?.code ??
    models.find((model) => model.unavailableReason)?.unavailableReason;
  return {
    id: 'catalog:empty',
    severity: 'warning',
    message:
      reason === undefined
        ? 'No AI models are currently available.'
        : `No AI models are currently available. ${availabilityMessage(reason)}`,
  };
}

// --- Failures -------------------------------------------------------------

const TRANSPORT_MESSAGES: Readonly<Record<string, string>> = {
  UNAUTHORIZED: 'Your session expired. Sign in again.',
  FORBIDDEN: 'You do not have access to this AI model.',
  TOO_MANY_REQUESTS: 'Too many requests. Wait a moment and try again.',
  TIMEOUT: 'The Crystal server did not respond in time.',
  INTERNAL_SERVER_ERROR: 'The Crystal server encountered an error.',
  BAD_GATEWAY: 'The Crystal server is temporarily unavailable.',
  SERVICE_UNAVAILABLE: 'The Crystal server is temporarily unavailable.',
  GATEWAY_TIMEOUT: 'The Crystal server did not respond in time.',
  AGENT_TURN_ACTIVE: 'The previous response is still in progress.',
  AGENT_NOT_FOUND: 'This conversation no longer exists.',
  AGENT_ACCESS_DENIED: 'You cannot ask the agent to work on this document.',
  AGENT_MODEL_UNAVAILABLE: 'This AI model is currently unavailable.',
  AGENT_INPUT_INVALID:
    'This message cannot be sent because it is empty or too long.',
};

/**
 * Known failure signals the client raises itself, by `Error.message`. Most are
 * stable codes; the sentences are the ones the conversation application throws
 * for conditions a user can meet.
 */
const KNOWN_FAILURES: Readonly<Record<string, string>> = {
  AGENT_DRAFT_TOO_LONG:
    'This message is too long to send. Attach it as a text file.',
  ATTACHMENT_UPLOAD_UNREADABLE: 'Could not read the attachment. Add it again.',
  ATTACHMENT_UPLOAD_TOO_LARGE: 'The attachment is too large (10 MB limit).',
  ATTACHMENT_UPLOAD_UNSUPPORTED:
    'Supported attachments: PNG, JPEG, SVG, TXT, MD, CSV, HTML, and JSON.',
  'AGENT_ATTACHMENT_REJECTED:unsupported-media-type':
    'Supported attachments: PNG, JPEG, SVG, TXT, MD, CSV, HTML, and JSON.',
  'AGENT_ATTACHMENT_REJECTED:too-large':
    'The attachment is too large (10 MB limit).',
  'AGENT_ATTACHMENT_REJECTED:media-type-mismatch':
    'The file content does not match its type.',
  'AGENT_ATTACHMENT_REJECTED:upload-unavailable':
    'Could not upload the attachment. Try again.',
  'AGENT_ATTACHMENT_REJECTED:invalid-url':
    'This link must be a valid http(s) URL.',
  'AGENT_ATTACHMENT_REJECTED:too-many':
    'You can add up to 8 attachments to one message.',
  'AGENT_ATTACHMENT_REJECTED:unknown-attachment':
    'The attachment is no longer available. Add it again.',
  LOCAL_AI_DEVICE_REQUIRED: AVAILABILITY_MESSAGES['agent.device-required'],
  LOCAL_AI_DEVICE_DISCONNECTED:
    AVAILABILITY_MESSAGES['agent.device-disconnected'],
  LOCAL_AI_CONNECT_FAILED: 'Could not connect to local AI.',
  LOCAL_AI_LOGIN_REQUIRED: 'Sign in again to use local AI.',
  LOCAL_AI_SESSION_CHANGED: 'The session changed during the response.',
  AI_EXECUTION_UNAVAILABLE: 'AI is not available in this editor.',
  // The on-device agent (local documents), by the helper's own codes.
  LOCAL_AGENT_UNAVAILABLE: AVAILABILITY_MESSAGES['agent.device-disconnected'],
  LOCAL_AGENT_UNAUTHORIZED: AVAILABILITY_MESSAGES['agent.device-disconnected'],
  LOCAL_AGENT_TOO_LARGE: 'This file is too large for AI on this device.',
  LOCAL_AGENT_NOT_OPEN: 'Open this file again to use AI on it.',
  DOCUMENT_SYNC_PENDING: 'This document is still syncing. Please try again.',
  'Message was cancelled': 'Sending was cancelled.',
};

const OFFLINE_MESSAGE =
  'Cannot connect to the Crystal server. Check your internet connection.';
export const GENERIC_TURN_FAILURE =
  'The agent could not complete its response.';
export const GENERIC_DELIVERY_FAILURE = 'Could not send the message.';

/**
 * A human-readable sentence for anything a turn, a delivery or a model
 * request threw. Never returns the raw exception text: an unrecognised error
 * gets the generic sentence, and the details stay in the console.
 */
export function agentFailureMessage(
  error: unknown,
  fallback: string = GENERIC_TURN_FAILURE,
): string {
  if (error instanceof WorkspaceEditDeniedError)
    return 'You need edit access to ask the agent to work on this workspace.';
  const code = orpcErrorCode(error);
  if (code !== undefined) {
    const known = messageForCode(TRANSPORT_MESSAGES, code, undefined);
    if (known) return known;
  }
  if (error instanceof DOMException && error.name === 'AbortError')
    return KNOWN_FAILURES['Message was cancelled']!;
  if (
    error instanceof TypeError &&
    /fetch|network|load failed/i.test(error.message)
  )
    return OFFLINE_MESSAGE;
  if (error instanceof Error) {
    const known = messageForCode(KNOWN_FAILURES, error.message, undefined);
    if (known) return known;
  }
  return fallback;
}

// --- Composer -------------------------------------------------------------

/**
 * Everything the composer area shows, in reading order, most severe first
 * within the same cause, with duplicates (same sentence from two causes)
 * dropped. Inputs are the facts; the relevance rules are applied here.
 */
export function composerNotices({
  catalog,
  selectedModel,
  submissionFailure,
  runInProgress = false,
  imageAttachmentsInvisible = false,
  onDeviceDocument,
}: Readonly<{
  catalog?: Parameters<typeof modelCatalogNotice>[0];
  selectedModel?: Readonly<{
    models: readonly AgentModelSummary[];
    id: string;
  }>;
  submissionFailure?: string | null;
  runInProgress?: boolean;
  imageAttachmentsInvisible?: boolean;
  /** Why the on-device agent cannot work on this (local) document right now. */
  onDeviceDocument?: 'unavailable' | 'too-large' | 'legacy-history-retained';
}>): readonly AiNotice[] {
  const notices: AiNotice[] = [];
  if (onDeviceDocument === 'too-large')
    notices.push({
      id: 'on-device:too-large',
      severity: 'error',
      message: KNOWN_FAILURES.LOCAL_AGENT_TOO_LARGE!,
    });
  else if (onDeviceDocument === 'unavailable')
    notices.push({
      id: 'on-device:unavailable',
      severity: 'warning',
      message: KNOWN_FAILURES.LOCAL_AGENT_UNAVAILABLE!,
    });
  if (onDeviceDocument === 'legacy-history-retained')
    notices.push({
      id: 'on-device:legacy-history-retained',
      severity: 'warning',
      message:
        'Earlier on-device AI history is preserved on this Mac, but its library cannot be verified. This library starts separate AI history; earlier sessions, undo, and attachments have not been imported.',
    });
  const catalogNotice = catalog ? modelCatalogNotice(catalog) : null;
  const canContinue = selectedModel?.models.some(
    (model) =>
      model.id === selectedModel.id && model.availability === 'available',
  );
  if (catalogNotice && (catalogNotice.id !== 'catalog:empty' || !canContinue))
    notices.push(catalogNotice);
  else if (selectedModel && !runInProgress) {
    const notice = selectedModelNotice(selectedModel.models, selectedModel.id);
    if (notice) notices.push(notice);
  }
  if (submissionFailure)
    notices.push({
      id: 'submission:failed',
      severity: 'error',
      message: submissionFailure,
    });
  if (imageAttachmentsInvisible)
    notices.push({
      id: 'attachments:not-visible',
      severity: 'info',
      message:
        'This model cannot view images; it can only see their attachment names.',
    });
  const seen = new Set<string>();
  return notices.filter((notice) => {
    if (seen.has(notice.message)) return false;
    seen.add(notice.message);
    return true;
  });
}

// --- Agent sessions ---------------------------------------------------------

/** Count a noun using English singular and plural forms. */
export function countWithNoun(
  count: number,
  forms: readonly [singular: string, plural: string],
): string {
  return `${count} ${count === 1 ? forms[0] : forms[1]}`;
}

export const AGENT_TOOL_STATUS_LABELS: Readonly<
  Record<AgentToolCardStatus, string | null>
> = {
  running: null,
  completed: null,
  failed: 'Failed',
};

export const AGENT_SUBAGENT_STATUS_LABELS: Readonly<
  Record<AgentSubagentStatus, string | null>
> = {
  running: null,
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
};

export const AGENT_ZOOM_FRAME_LABEL = 'Zoom to frame';
export const AGENT_SUBAGENTS_LIST_LABEL = 'Subagents';
export const AGENT_FRAME_GONE_NOTICE: AiNotice = {
  id: 'agent-frame:gone',
  severity: 'info',
  message: 'This frame is no longer in the document.',
};

/** Canvas and native image inspection share one label and presentation family. */
export const AGENT_IMAGE_TOOLS: readonly string[] = [
  'look',
  'native:codex:view_image',
  'native:claude:view_image',
];
const AGENT_IMAGE_TOOL_LABEL = 'Viewed an image';

export const AGENT_IMAGE_SEARCH_PROVIDER = {
  name: 'Pexels',
  url: 'https://www.pexels.com/',
} as const;
const IMAGE_SEARCH_LABELS: ActivityLabels = {
  running: `Searching images on ${AGENT_IMAGE_SEARCH_PROVIDER.name}`,
  completed: `Searched images on ${AGENT_IMAGE_SEARCH_PROVIDER.name}`,
};
const WAIT_AGENTS_LABELS: ActivityLabels = {
  running: 'Subagents working',
  completed: 'Waited for subagents',
};
const BROWSER_ACTIVITY_LABELS: ActivityLabels = {
  running: 'Using browser',
  completed: 'Browser activity',
};

/** Native tools share the normal cards, with fixed copy that never includes CLI input. */
const COMMAND_LABELS: ActivityLabels = {
  running: 'Running command',
  completed: 'Ran command',
};
const NATIVE_TOOL_LABELS: Readonly<Record<string, ActivityLabels>> = {
  'native:claude:Bash': COMMAND_LABELS,
  'native:claude:TaskStop': { running: 'Stopping command' },
  'native:claude:Read': { running: 'Reading file' },
  'native:claude:Edit': { running: 'Editing file' },
  'native:claude:Write': { running: 'Writing file' },
  'native:claude:WebSearch': { running: 'Searching web' },
  'native:claude:WebFetch': { running: 'Reading web page' },
  'native:claude:Glob': { running: 'Searching files' },
  'native:claude:Grep': { running: 'Searching files' },
  'native:codex:exec_command': COMMAND_LABELS,
  'native:codex:write_stdin': COMMAND_LABELS,
  'native:codex:apply_patch': { running: 'Editing files' },
  'native:codex:web_search': { running: 'Searching web' },
  'native:codex:web.run': { running: 'Searching web' },
};

const PROJECT_ACTIVITY_LABELS: ReadonlyMap<string, ActivityLabels> = new Map([
  ['create', { running: 'Creating project', completed: 'Created project' }],
  ['list', { running: 'Checking projects', completed: 'Checked projects' }],
  ['get', { running: 'Checking project', completed: 'Checked project' }],
  ['get_sync', { running: 'Checking code mappings', completed: 'Checked code mappings' }],
  [
    'save_sync',
    { running: 'Saving code mapping', completed: 'Code mapping request finished' },
  ],
  [
    'remove_sync',
    { running: 'Removing code mapping', completed: 'Code mapping request finished' },
  ],
  [
    'set_preview_command',
    { running: 'Configuring preview', completed: 'Saved preview settings' },
  ],
  [
    'open_preview',
    { running: 'Opening preview', completed: 'Preview requested' },
  ],
  [
    'register_preview_process',
    { running: 'Connecting to preview', completed: 'Connected to preview' },
  ],
  [
    'refresh_repository',
    {
      running: 'Checking repository link',
      completed: 'Checked repository link',
    },
  ],
]);
export const PROJECT_ACTIVITY_LABEL = 'Project activity';

function codeProjectLabel(subject: string | null, status: AgentToolCardStatus) {
  const [action, outcome] = subject?.split(':') ?? [];
  if (status === 'completed') {
    if (action === 'save_sync' || action === 'remove_sync') {
      if (outcome === 'in_sync') return 'Code is in sync';
      if (outcome === 'out_of_sync') return 'Code is out of sync';
      if (outcome === 'unmapped') return 'No code mapping';
    }
    if (action === 'open_preview') {
      if (outcome === 'ready') return 'Preview ready';
      if (outcome === 'waiting') return 'Waiting for preview';
      if (outcome === 'failed') return 'Preview couldn’t start';
      if (outcome === 'stopped') return 'Preview stopped';
    }
    if (action === 'create') {
      if (outcome === 'preparing') return 'Project setup started';
      if (outcome === 'failed') return 'Project setup failed';
    }
  }
  const labels = action ? PROJECT_ACTIVITY_LABELS.get(action) : undefined;
  return labels
    ? activityLabelForStatus(labels, status)
    : PROJECT_ACTIVITY_LABEL;
}

function beginWorkLabel(
  subject: string | null,
  count: number,
  status: AgentToolCardStatus,
): string {
  if (subject === 'code:ready' && status === 'completed')
    return `Started code work · ${readyForDevLabel('ready', count, status)}`;
  const work = subject === 'code' ? 'code work' : 'work';
  if (status !== 'completed') return `Starting ${work}`;
  return count > 0
    ? `Started ${work} on ${countWithNoun(count, ['layer', 'layers'])}`
    : `Started ${work}`;
}

function readyForDevLabel(
  subject: string | null,
  count: number,
  status: AgentToolCardStatus,
): string {
  const layers = count ? countWithNoun(count, ['layer', 'layers']) : 'layers';
  if (status === 'completed') {
    if (subject === 'ready') return `Marked ${layers} as ready for dev`;
    if (subject === 'not_ready') return `Cleared ready for dev on ${layers}`;
    if (subject === 'already_ready') return `${layers} already ready for dev`;
    if (subject === 'already_not_ready') return `Ready for dev already off on ${layers}`;
    return count > 0 ? 'Updated ready for dev' : 'Ready for dev activity';
  }
  if (subject === 'ready') return `Marking ${layers} as ready for dev`;
  if (subject === 'not_ready') return `Clearing ready for dev on ${layers}`;
  return 'Updating ready for dev';
}

/** A tool card's one-line title, from the event's structured facts. */
export function agentToolCardLabel(
  input: Readonly<{
    name: string;
    subject: string | null;
    count: number;
    status: AgentToolCardStatus;
    hasPreview?: boolean;
  }>,
): string {
  if (input.name === 'code_project')
    return codeProjectLabel(input.subject, input.status);
  if (input.name === 'begin_work')
    return beginWorkLabel(input.subject, input.count, input.status);
  if (input.name === 'set_ready_for_dev')
    return readyForDevLabel(input.subject, input.count, input.status);
  if (input.name === 'manage_agents') return agentManagementLabel(input);
  if (input.name === 'browser')
    return input.hasPreview && input.status === 'completed'
      ? 'Browser preview'
      : activityLabelForStatus(BROWSER_ACTIVITY_LABELS, input.status);
  return activityLabelForStatus(
    (input.name === 'wait_agents'
      ? WAIT_AGENTS_LABELS
      : input.name === 'search_images'
        ? IMAGE_SEARCH_LABELS
        : Object.hasOwn(NATIVE_TOOL_LABELS, input.name)
          ? NATIVE_TOOL_LABELS[input.name]
          : undefined) ?? {
      running: agentToolRunningLabel(input),
    },
    input.status,
  );
}

/** Management receipts do not prove that a subagent processed the request. */
function agentManagementLabel({
  subject,
  count,
}: Readonly<{ subject: string | null; count: number }>): string {
  const agent = count > 1 ? 'subagents' : 'subagent';
  switch (subject) {
    case 'send':
      return `Sending message to ${agent}`;
    case 'list':
      return 'Checking subagents';
    case 'cancel':
      return `Stopping ${agent}`;
    case 'add_frames':
      return count > 1
        ? 'Updating subagent assignments'
        : 'Updating subagent assignment';
    default:
      return 'Managing subagents';
  }
}

/** Consecutive calls use neutral or plural copy; each call retains its own title. */
export function agentToolGroupLabel(
  input: Readonly<{
    name: string;
    status: AgentToolCardStatus;
  }>,
): string {
  return AGENT_IMAGE_TOOLS.includes(input.name)
    ? 'Viewed images'
    : agentToolCardLabel({ ...input, subject: null, count: 0 });
}

function agentToolRunningLabel({
  name,
  subject,
}: Readonly<{
  name: string;
  subject: string | null;
}>): string {
  if (AGENT_IMAGE_TOOLS.includes(name)) return AGENT_IMAGE_TOOL_LABEL;
  switch (name) {
    case 'assets':
      return 'Checking assets';
    case 'read':
      return subject ? `Reading: ${subject}` : 'Reading page';
    case 'find_context':
      return 'Searching canvas';
    case 'inspect':
      return 'Inspecting canvas';
    case 'edit':
      return 'Editing';
    case 'guide':
      return subject ? `Guidance: ${subject}` : 'Guidance';
    case 'search_icons':
      return 'Searching icons';
    case 'place_icon':
      return subject ? `Icon: ${subject}` : 'Icon';
    case 'place_image':
      return subject ? `Photo: ${subject}` : 'Photo';
    case 'place_attachment':
      return subject ? `Attachment: ${subject}` : 'Placing attachment';
    case 'read_attachment':
      return 'Reading attachment';
    case 'spawn_agents':
      return 'Subagents';
    case 'ask_parent':
      return 'Asking for clarification';
    default:
      return 'Using tool';
  }
}

/** Why an agent turn ended `failed`, by the contract's closed code. */
const AGENT_TURN_FAILURE_MESSAGES: Readonly<
  Record<AgentTurnFailureCode, string>
> = {
  'model-unavailable': 'This AI model is currently unavailable.',
  'device-not-bound':
    'This conversation lost its connection to the model on this device. Reconnect and try again.',
  'device-unreachable': 'Could not connect to local AI on your Mac.',
  'device-recovery-unavailable':
    'Could not confirm the local agent’s previous work. Changes made so far remain. Reconnect and try again.',
  'model-usage-limit':
    'The AI usage limit was reached. Try again when it resets.',
  'model-rate-limited':
    'The AI model received too many requests. Try again shortly.',
  'model-overloaded': 'The AI model is overloaded. Try again shortly.',
  'model-refused': 'The AI model declined this request.',
  'model-context-too-long':
    'This conversation is too long for this model. Start a new conversation.',
  'model-output-truncated':
    'The AI model’s response was too long and was truncated. Try splitting your request.',
  'model-failed':
    'The AI model returned an error and did not complete its response.',
  'deadline-exceeded': 'The agent ran out of time for this turn.',
  'step-limit': 'The agent reached the step limit for this turn.',
  'token-budget': 'The agent used the full budget for this turn.',
  'history-limit':
    'This turn gathered more context than the agent can hold. Select a smaller part of the design and try again.',
  'no-progress': 'The agent stopped making progress and ended the turn.',
  'document-unavailable': 'The document was unavailable to the agent.',
  'retries-exhausted':
    'The agent could not complete this turn after several attempts.',
  interrupted: 'This turn was interrupted. Try again to continue.',
  internal: 'The Crystal server encountered an error during this response.',
};

export function agentTurnFailureNotice(
  code: AgentTurnFailureCode,
  usageLimitResetsAt?: number,
  failureMessage?: string,
): AiNotice {
  const detail = failureMessage?.trim();
  let message = detail || AGENT_TURN_FAILURE_MESSAGES[code];
  if (
    !detail &&
    code === 'model-usage-limit' &&
    usageLimitResetsAt !== undefined
  ) {
    const reset = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(usageLimitResetsAt * 1000);
    message = `The AI usage limit was reached. Try again after ${reset}.`;
  }
  return {
    id: `agent-turn:${code}`,
    severity: 'error',
    message,
    action: 'retry-turn',
  };
}

export const AGENT_TURN_CANCELLED_NOTICE: AiNotice = {
  id: 'agent-turn:cancelled',
  severity: 'info',
  message: 'The agent was stopped. Changes made so far remain.',
  action: 'retry-turn',
};

type VisibleAgentSessionNoticeCode = Exclude<
  AgentSessionNoticeCode,
  'lint-unavailable'
>;

const AGENT_SESSION_NOTICE_MESSAGES: Readonly<
  Record<VisibleAgentSessionNoticeCode, string>
> = {
  'look-unavailable': 'Could not render the design preview.',
  'output-truncated':
    'The model response was truncated; the agent is continuing.',
  'history-compacted': 'Older turns were summarized to fit the conversation.',
  'attachments-not-visible':
    'This model cannot view images; it can only see their attachment names.',
  'attachment-unavailable': 'An attachment is no longer available.',
};

export function agentSessionNotice(
  code: VisibleAgentSessionNoticeCode,
  severity: AiNoticeSeverity,
  key: string,
): AiNotice {
  return {
    id: `agent-notice:${key}`,
    severity,
    message: AGENT_SESSION_NOTICE_MESSAGES[code],
  };
}

export function agentChildCardLabel(index: number): string {
  return `Subagent ${index + 1}`;
}

/** What an Undo turn that could not undo everything says; `null` when it undid the whole turn. */
export function agentUndoNotice(
  result: Readonly<{ undone: number; remaining: number }>,
): AiNotice | null {
  if (result.remaining > 0)
    return {
      id: 'agent-undo:partial',
      severity: 'info',
      message:
        'Part of this turn was undone. The remaining changes conflict with your later edits.',
    };
  if (result.undone === 0)
    return {
      id: 'agent-undo:none',
      severity: 'info',
      message: 'This turn can no longer be undone in this tab.',
    };
  return null;
}

/** Server Undo describes inverse patch operations, never layers or a tab-local stack. */
export function agentServerUndoNotice(
  result: Readonly<{
    result: AgentUndoTurnResult['result'];
    reverted: number;
    skipped: number;
  }>,
): AiNotice {
  switch (result.result) {
    case 'undone':
      return {
        id: 'agent-undo:undone',
        severity: 'info',
        message: 'Changes from this turn were undone.',
      };
    case 'partial':
      return {
        id: 'agent-undo:partial',
        severity: 'warning',
        message:
          'Some changes were undone. The rest conflict with later edits.',
      };
    case 'conflict':
      return {
        id: 'agent-undo:conflict',
        severity: 'warning',
        message:
          'The changes could not be undone because they conflict with later edits. You can try again.',
      };
    case 'already-undone':
      return {
        id: 'agent-undo:already-undone',
        severity: 'info',
        message: 'Changes from this turn were already undone.',
      };
    case 'no-writes':
      return {
        id: 'agent-undo:no-writes',
        severity: 'info',
        message: 'This turn made no changes to the document.',
      };
  }
}

export const AGENT_UNDO_FAILED_NOTICE: AiNotice = {
  id: 'agent-undo:failed',
  severity: 'error',
  message: 'Could not undo this turn. Try again.',
  action: 'dismiss',
};

export const AGENT_STREAM_RECONNECTING_NOTICE: AiNotice = {
  id: 'agent-stream:reconnecting',
  severity: 'info',
  message: 'Reconnecting to the agent…',
};

export const AGENT_CONNECTION_LOST_NOTICE: AiNotice = {
  id: 'agent-connection:lost',
  severity: 'warning',
  message: 'Connection lost. The agent’s current progress is unknown.',
  action: 'retry-connection',
};

export const AGENT_STREAM_CLOSED_NOTICE: AiNotice = {
  id: 'agent-stream:closed',
  severity: 'error',
  message: 'This conversation can no longer be followed. Reload the page.',
};

export const AGENT_TURN_ACTION_LABELS = {
  undo: 'Undo turn',
  retry: 'Retry',
  showChanges: 'Show changes',
  zoomToFrame: AGENT_ZOOM_FRAME_LABEL,
} as const;

export const AGENT_SESSION_UNTITLED = 'New conversation';
export const AGENT_LOOK_IMAGE_ALT = 'Design preview';

export const AGENT_RETRY_CONTEXT_UNAVAILABLE =
  'Could not restore this message’s original page and selection. Send a new message to continue.';
