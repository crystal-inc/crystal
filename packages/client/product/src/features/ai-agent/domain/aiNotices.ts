import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
  ConversationTurnFailureCode,
} from '@repo/api-contracts';
import { orpcErrorCode } from '@/shared/api/orpcError';
import type { AiConversationNotice } from './aiTask';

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
export type AiNoticeAction = 'retry-turn' | 'reload-models' | 'dismiss';

export interface AiNotice {
  /** Stable per cause, so a list can key on it and deduplicate by it. */
  readonly id: string;
  readonly severity: AiNoticeSeverity;
  readonly message: string;
  readonly action?: AiNoticeAction;
}

export const AI_NOTICE_ACTION_LABELS: Readonly<Record<AiNoticeAction, string>> =
  {
    'retry-turn': 'Spróbuj ponownie',
    'reload-models': 'Wczytaj ponownie',
    dismiss: 'Zamknij',
  };

type AvailabilityCode = NonNullable<AgentModelSummary['unavailableReason']>;

const AVAILABILITY_MESSAGES: Readonly<Record<AvailabilityCode, string>> = {
  'agent.executable-missing': 'Zainstaluj CLI tego dostawcy na tym urządzeniu.',
  'agent.provider-not-authenticated':
    'Zaloguj się w lokalnym CLI tego dostawcy.',
  'agent.process-startup-failed':
    'Nie udało się uruchomić lokalnego CLI tego dostawcy.',
  'agent.unsupported-version': 'Zaktualizuj lokalne CLI tego dostawcy.',
  'agent.device-required': 'Lokalne AI wymaga aplikacji Crystal na macOS.',
  'agent.device-disconnected': 'Lokalne AI jest teraz niedostępne.',
  'agent.continuation-unavailable':
    'Tej rozmowy nie można kontynuować na tym urządzeniu.',
};

/** Why a model (or local AI as a whole) cannot be used. */
export function availabilityMessage(
  code: AvailabilityCode | undefined,
): string {
  return code === undefined
    ? 'Ten model jest obecnie niedostępny.'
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
  if (local.some((model) => model.availability === 'available')) return null;
  const code =
    diagnostics.find((diagnostic) => DEVICE_CODES.has(diagnostic.code))?.code ??
    local.find((model) => model.unavailableReason)?.unavailableReason;
  if (code === 'agent.device-required')
    return 'Dostępne w aplikacji Crystal na macOS.';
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
      message: 'Ten model nie jest już dostępny. Rozpocznij nową rozmowę.',
    };
  if (model.availability === 'available') return null;
  return {
    id: `model:${model.unavailableReason ?? 'unavailable'}`,
    severity: 'warning',
    message: `${model.displayName} jest niedostępny. ${availabilityMessage(
      model.unavailableReason,
    )}`,
  };
}

export type AgentModelCatalogStatus = 'loading' | 'ready' | 'error';

/**
 * The notice for the model catalog as a whole: it failed to load, or it loaded
 * and offers nothing to run. `null` while loading or while anything is usable.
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
      message: 'Nie udało się wczytać modeli AI.',
      action: 'reload-models',
    };
  if (status !== 'ready') return null;
  if (models.some((model) => model.availability === 'available')) return null;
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
        ? 'Żaden model AI nie jest teraz dostępny.'
        : `Żaden model AI nie jest teraz dostępny. ${availabilityMessage(reason)}`,
  };
}

// --- Failures -------------------------------------------------------------

const TRANSPORT_MESSAGES: Readonly<Record<string, string>> = {
  UNAUTHORIZED: 'Sesja wygasła. Zaloguj się ponownie.',
  FORBIDDEN: 'Nie masz dostępu do tego modelu AI.',
  TOO_MANY_REQUESTS: 'Zbyt wiele zapytań. Odczekaj chwilę i spróbuj ponownie.',
  TIMEOUT: 'Serwer Crystal nie odpowiedział na czas.',
  INTERNAL_SERVER_ERROR: 'Serwer Crystal napotkał błąd.',
  BAD_GATEWAY: 'Serwer Crystal jest chwilowo niedostępny.',
  SERVICE_UNAVAILABLE: 'Serwer Crystal jest chwilowo niedostępny.',
  GATEWAY_TIMEOUT: 'Serwer Crystal nie odpowiedział na czas.',
};

/**
 * Known failure signals the client raises itself, by `Error.message`. Most are
 * stable codes; the sentences are the ones the conversation application throws
 * for conditions a user can meet.
 */
const KNOWN_FAILURES: Readonly<Record<string, string>> = {
  LOCAL_AI_DEVICE_REQUIRED: AVAILABILITY_MESSAGES['agent.device-required'],
  LOCAL_AI_DEVICE_DISCONNECTED:
    AVAILABILITY_MESSAGES['agent.device-disconnected'],
  LOCAL_AI_CONNECT_FAILED: 'Nie udało się połączyć z lokalnym AI.',
  LOCAL_AI_LOGIN_REQUIRED: 'Zaloguj się ponownie, aby użyć lokalnego AI.',
  LOCAL_AI_SESSION_CHANGED: 'Sesja zmieniła się w trakcie odpowiedzi.',
  AI_SESSION_CHANGED: 'Sesja zmieniła się w trakcie odpowiedzi.',
  AI_EXECUTION_UNAVAILABLE: 'AI nie jest dostępne w tym edytorze.',
  'Conversation runtime is unavailable': 'AI nie jest dostępne w tym edytorze.',
  'Canvas target unavailable': 'Brak strony, na której agent mógłby pracować.',
  'Conversation continuation is unavailable':
    AVAILABILITY_MESSAGES['agent.continuation-unavailable'],
  'Conversation already has a nonterminal turn':
    'Poprzednia odpowiedź jeszcze się nie zakończyła.',
  'Conversation is being deleted': 'Ta rozmowa jest usuwana.',
  'Conversation no longer exists': 'Ta rozmowa już nie istnieje.',
  'Message was cancelled': 'Wysyłanie zostało anulowane.',
  'Queued message was cancelled': 'Wysyłanie zostało anulowane.',
  'Canvas work could not accept the message. Try again.':
    'Agent pracujący na kanwie nie przyjął wiadomości.',
  'Crystal could not confirm whether the message was sent':
    'Nie udało się potwierdzić, czy wiadomość została wysłana.',
};

/** A turn whose stream closed without saying how it ended. */
export const RUN_ENDED_WITHOUT_RESULT =
  'Odpowiedź agenta urwała się przed zakończeniem.';

const OFFLINE_MESSAGE =
  'Brak połączenia z serwerem Crystal. Sprawdź połączenie z internetem.';
export const GENERIC_TURN_FAILURE = 'Nie udało się ukończyć odpowiedzi agenta.';
export const GENERIC_DELIVERY_FAILURE = 'Nie udało się wysłać wiadomości.';

/**
 * A human-readable sentence for anything a turn, a delivery or a model
 * request threw. Never returns the raw exception text: an unrecognised error
 * gets the generic sentence, and the details stay in the console.
 */
export function agentFailureMessage(
  error: unknown,
  fallback: string = GENERIC_TURN_FAILURE,
): string {
  const code = orpcErrorCode(error);
  if (code !== undefined) {
    const known = TRANSPORT_MESSAGES[code];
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
    const known =
      KNOWN_FAILURES[error.message] ??
      (error.message.startsWith('Conversation not found')
        ? KNOWN_FAILURES['Conversation no longer exists']
        : undefined);
    if (known) return known;
  }
  return fallback;
}

// --- Turn failure causes --------------------------------------------------

/**
 * Why a turn did not complete, by the server's closed failure code. Every code
 * the contract names has words here, so the compiler refuses a new code that
 * nobody explained.
 */
const TURN_FAILURE_MESSAGES: Readonly<
  Record<ConversationTurnFailureCode, string>
> = {
  'model-timeout': 'Model AI nie odpowiedział na czas. Spróbuj ponownie.',
  'model-failed': 'Model AI zwrócił błąd i nie ukończył odpowiedzi.',
  'model-unavailable': 'Ten model AI jest teraz niedostępny.',
  'provider-not-authenticated': 'Dostawca tego modelu AI nie jest zalogowany.',
  'cancellation-unconfirmed':
    'Nie udało się potwierdzić zatrzymania agenta. Mógł jeszcze pracować.',
  'design-run-failed': 'Projekt nie powstał — agent projektowy zakończył pracę błędem.',
  'design-run-blocked':
    'Agent projektowy został zablokowany, zanim zmienił kanwę.',
  'design-run-needs-context':
    'Agent projektowy potrzebuje dokładniejszych wskazówek, żeby to zaprojektować.',
  'design-run-conflict':
    'Agent projektowy zatrzymał się na sprzecznej zmianie na kanwie.',
  'design-run-refused':
    'Na kanwie trwa już inna praca agenta. Poczekaj, aż się zakończy.',
  'design-run-unconfirmed':
    'Nie udało się potwierdzić wyniku pracy na kanwie. Sprawdź kanwę.',
  internal: 'Serwer Crystal napotkał błąd podczas tej odpowiedzi.',
};

const TURN_FAILURE_PREFIX = 'turn-failure:';

function isTurnFailureCode(
  value: string,
): value is ConversationTurnFailureCode {
  return Object.hasOwn(TURN_FAILURE_MESSAGES, value);
}

/** The sentence for a turn's failure cause. */
export function turnFailureMessage(code: ConversationTurnFailureCode): string {
  return TURN_FAILURE_MESSAGES[code];
}

/**
 * What a turn stores for its failure cause: the stable code, never words, so a
 * stored conversation is re-worded by whatever catalogue reads it later.
 */
export function turnFailureRecord(code: ConversationTurnFailureCode): string {
  return `${TURN_FAILURE_PREFIX}${code}`;
}

// --- Canvas work ------------------------------------------------------------

/** Canvas work the client could not run or report for a turn. */
export const CANVAS_WORK_FAILURE =
  'Nie udało się połączyć z pracą na kanwie. Wynik projektu może być niepotwierdzony.';
/** The run diagnostic code the client records for {@link CANVAS_WORK_FAILURE}. */
export const CANVAS_WORK_CONNECTION_FAILED = 'client.canvas-work-failed';

/** Live run diagnostics, mapped from stable codes without showing raw text. */
const RUN_DIAGNOSTIC_MESSAGES: Readonly<Record<string, string>> = {
  'google-vertex.timeout': TURN_FAILURE_MESSAGES['model-timeout'],
  'google-vertex.turn-failed': TURN_FAILURE_MESSAGES['model-failed'],
  'agent.cancellation-unconfirmed':
    TURN_FAILURE_MESSAGES['cancellation-unconfirmed'],
  'agent.canvas-result-reconciliation-failed':
    TURN_FAILURE_MESSAGES['design-run-unconfirmed'],
  'agent.session-cleanup-failed':
    'Odpowiedź zapisano, ale nie udało się zamknąć sesji dostawcy AI.',
  [CANVAS_WORK_CONNECTION_FAILED]: CANVAS_WORK_FAILURE,
};
const UNKNOWN_RUN_DIAGNOSTIC = 'Wystąpił błąd podczas pracy agenta.';

// --- Conversation history -------------------------------------------------

/** A follow-up message waiting for the running turn to finish. */
export const QUEUED_MESSAGE_NOTICE =
  'W kolejce — wiadomość zostanie wysłana po zakończeniu bieżącej odpowiedzi.';

/** The terminal-status sentences the conversation application persists. */
const TURN_STATUS_MESSAGES: Readonly<Record<string, string>> = {
  'The agent could not complete this turn':
    'Agent nie ukończył tej odpowiedzi.',
  'The agent turn was interrupted': 'Odpowiedź agenta została przerwana.',
  'The agent is currently unavailable': 'Agent był wtedy niedostępny.',
  'The native conversation is unavailable':
    'Tej rozmowy nie można już kontynuować u tego dostawcy.',
  'Crystal could not confirm how this turn ended':
    'Nie udało się potwierdzić, jak zakończyła się ta odpowiedź.',
  'This turn did not complete': 'Ta odpowiedź się nie zakończyła.',
};

const TURN_STATUS_FALLBACK: Readonly<
  Record<AiConversationNotice['kind'], string>
> = {
  pending: 'Oczekiwanie na odpowiedź agenta…',
  failed: 'Agent nie ukończył tej odpowiedzi.',
  interrupted: 'Odpowiedź agenta została przerwana.',
  unknown: 'Nie udało się potwierdzić, jak zakończyła się ta odpowiedź.',
};

/**
 * The sentence a stored turn status is shown with in the transcript. The
 * client's own terminal sentences are translated; any other stored text is a
 * specific, already human-readable cause recorded with the turn and is kept.
 */
export function conversationTurnMessage(
  kind: AiConversationNotice['kind'],
  storedError: string | undefined,
): string {
  if (storedError === undefined || storedError.trim() === '')
    return TURN_STATUS_FALLBACK[kind];
  if (storedError.startsWith(TURN_FAILURE_PREFIX)) {
    const code = storedError.slice(TURN_FAILURE_PREFIX.length);
    return isTurnFailureCode(code)
      ? TURN_FAILURE_MESSAGES[code]
      : TURN_STATUS_FALLBACK[kind];
  }
  return TURN_STATUS_MESSAGES[storedError] ?? storedError;
}

/** How loudly a stored turn status reads in the transcript. */
export function conversationTurnSeverity(
  kind: AiConversationNotice['kind'],
): AiNoticeSeverity {
  switch (kind) {
    case 'pending':
      return 'info';
    case 'unknown':
    case 'interrupted':
      return 'warning';
    case 'failed':
      return 'error';
  }
}

// --- Composer -------------------------------------------------------------

/** The unsent-draft recovery store's own (English) sentences. */
const RECOVERY_MESSAGES: Readonly<Record<string, string>> = {
  'Saved draft recovery data could not be read.':
    'Nie udało się odczytać zapisanych szkiców.',
  'Draft recovery storage is full. Keep this tab open or copy your unsent messages.':
    'Brak miejsca na zapis szkiców. Nie zamykaj tej karty albo skopiuj niewysłane wiadomości.',
  'Draft changes could not be saved on this device. Keep this tab open or copy your unsent messages.':
    'Nie udało się zapisać szkiców na tym urządzeniu. Nie zamykaj tej karty albo skopiuj niewysłane wiadomości.',
};

/**
 * Everything the composer area shows, in reading order, most severe first
 * within the same cause, with duplicates (same sentence from two causes)
 * dropped. Inputs are the facts; the relevance rules are applied here.
 */
export function composerNotices({
  catalog,
  selectedModel,
  runDiagnostics = [],
  runFailure,
  submissionFailure,
  recoverySaveFailure,
  attachmentNotice,
  unsupportedAttachments = false,
  runInProgress = false,
}: Readonly<{
  catalog?: Parameters<typeof modelCatalogNotice>[0];
  /** The conversation's bound model. Omitted when no conversation exists. */
  selectedModel?: Readonly<{
    models: readonly AgentModelSummary[];
    id: string;
  }>;
  runDiagnostics?: ReadonlyArray<
    Readonly<{ level: AiNoticeSeverity; code: string; message: string }>
  >;
  /**
   * A turn that failed while in flight (already a readable sentence), and
   * whether it can be sent again; otherwise the notice can only be dismissed.
   */
  runFailure?: Readonly<{ message: string; retryable: boolean }> | null;
  submissionFailure?: string | null;
  recoverySaveFailure?: string | null;
  attachmentNotice?: string | null;
  unsupportedAttachments?: boolean;
  /** A running turn already has its model; availability is moot until it ends. */
  runInProgress?: boolean;
}>): readonly AiNotice[] {
  const notices: AiNotice[] = [];
  const catalogNotice = catalog ? modelCatalogNotice(catalog) : null;
  if (catalogNotice) notices.push(catalogNotice);
  else if (selectedModel && !runInProgress) {
    const notice = selectedModelNotice(selectedModel.models, selectedModel.id);
    if (notice) notices.push(notice);
  }
  runDiagnostics.forEach((diagnostic, index) => {
    if (diagnostic.level === 'info') return;
    notices.push({
      id: `run:${diagnostic.code}:${index}`,
      severity: diagnostic.level,
      message:
        RUN_DIAGNOSTIC_MESSAGES[diagnostic.code] ?? UNKNOWN_RUN_DIAGNOSTIC,
    });
  });
  if (runFailure)
    notices.push({
      id: 'run:failed',
      severity: 'error',
      message: runFailure.message,
      action: runFailure.retryable ? 'retry-turn' : 'dismiss',
    });
  if (submissionFailure)
    notices.push({
      id: 'submission:failed',
      severity: 'error',
      message: submissionFailure,
    });
  if (recoverySaveFailure)
    notices.push({
      id: 'recovery:failed',
      severity: 'error',
      message: RECOVERY_MESSAGES[recoverySaveFailure] ?? recoverySaveFailure,
    });
  if (attachmentNotice)
    notices.push({
      id: 'attachments:notice',
      severity: 'info',
      message: attachmentNotice,
    });
  if (unsupportedAttachments)
    notices.push({
      id: 'attachments:unsupported',
      severity: 'info',
      message:
        'Załączników nie można jeszcze wysyłać w tym czacie. Usuń je, aby wysłać wiadomość.',
    });
  const seen = new Set<string>();
  return notices.filter((notice) => {
    if (seen.has(notice.message)) return false;
    seen.add(notice.message);
    return true;
  });
}
