use std::{
    collections::{BTreeMap, BTreeSet},
    ffi::CStr,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
    },
    time::Instant,
};

use rquickjs::{
    Context, Ctx, Error as JsError, Exception, Function, Module, Object, Persistent, Promise,
    Runtime, Value,
    loader::{ImportAttributes, Loader, Resolver},
    promise::PromiseState,
};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use thiserror::Error;

use crate::{CancellationToken, ENGINE_VERSION, ExecutionLimits, rpc::GuestRpcCall};

const CAPABILITY_MODULE: &str = "@crystal/plugin";
/// One helper process owns one guest execution lane. Plugin concurrency is
/// process-level; the non-parallel QuickJS build is never entered concurrently.
static GUEST_EXECUTION: Mutex<()> = Mutex::new(());
const CAPABILITY_SOURCE: &str = r#"
const pending = new Map();
export function rpc(method, payload) {
  if (typeof method !== 'string' || method.length === 0) {
    throw new TypeError('rpc method must be a non-empty string');
  }
  const sequence = globalThis.__crystalRpc(method, JSON.stringify(payload));
  return new Promise((resolve, reject) => {
    pending.set(sequence, { resolve, reject });
  });
}
Object.defineProperty(globalThis, '__crystalReceive', {
  configurable: false,
  writable: false,
  value(sequence, ok, payloadJson) {
    const completion = pending.get(sequence);
    if (!completion) throw new Error('unknown or already completed RPC sequence');
    pending.delete(sequence);
    const payload = JSON.parse(payloadJson);
    if (ok) completion.resolve(payload);
    else {
      const error = new Error(
        payload && typeof payload === 'object' && typeof payload.message === 'string'
          ? payload.message
          : 'host RPC failed'
      );
      error.name = 'PluginRpcError';
      error.cause = payload;
      completion.reject(error);
    }
  },
});
"#;
const REMOVE_AMBIENT_AUTHORITY: &str = r#"
delete globalThis.Date;
Object.defineProperty(Math, 'random', { value: undefined, writable: false, configurable: false });
"#;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GuestProgram {
    pub entry_module: String,
    pub modules: BTreeMap<String, String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum GuestSessionState {
    Waiting {
        rpc_calls: Vec<JsonValue>,
    },
    Completed {
        result: JsonValue,
        rpc_calls: Vec<JsonValue>,
    },
}

pub struct GuestSession {
    evaluation: Option<Persistent<Promise<'static>>>,
    namespace: Option<Persistent<Object<'static>>>,
    context: Context,
    runtime: Runtime,
    calls: Arc<Mutex<Vec<GuestRpcCall>>>,
    pending_sequences: BTreeSet<u64>,
    limits: ExecutionLimits,
    cancellation: CancellationToken,
    turn_deadline: Arc<Mutex<Option<Instant>>>,
    deadline_reached: Arc<AtomicBool>,
    module_denial: Arc<Mutex<Option<String>>>,
    terminal_error: Arc<Mutex<Option<GuestErrorKind>>>,
    state: GuestSessionState,
}

impl std::fmt::Debug for GuestSession {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("GuestSession")
            .field("state", &self.state)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GuestErrorKind {
    InvalidProgram,
    InvalidLimits,
    SourceTooLarge,
    ModuleDenied,
    GuestException,
    ResultNotSerializable,
    ResultTooLarge,
    RpcFrameTooLarge,
    RpcCallLimitExceeded,
    PendingJobLimitExceeded,
    MemoryLimitExceeded,
    StackLimitExceeded,
    DeadlineExceeded,
    Cancelled,
    EngineMismatch,
}

#[derive(Debug, Error)]
#[error("{kind:?}: {message}")]
pub struct GuestError {
    kind: GuestErrorKind,
    message: String,
}

impl GuestError {
    pub const fn kind(&self) -> GuestErrorKind {
        self.kind
    }

    fn new(kind: GuestErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

#[derive(Clone)]
struct ClosedResolver {
    module_names: BTreeSet<String>,
    denial: Arc<Mutex<Option<String>>>,
}

impl Resolver for ClosedResolver {
    fn resolve<'js>(
        &mut self,
        _ctx: &Ctx<'js>,
        base: &str,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<String> {
        if name == CAPABILITY_MODULE {
            return Ok(name.into());
        }
        let resolved = resolve_module_name(base, name).ok_or_else(|| {
            *self.denial.lock().expect("module denial mutex poisoned") =
                Some(format!("{base} -> {name}"));
            JsError::new_resolving_message(
                base,
                name,
                "module specifier is outside the installed artifact",
            )
        })?;
        if self.module_names.contains(&resolved) {
            Ok(resolved)
        } else {
            *self.denial.lock().expect("module denial mutex poisoned") =
                Some(format!("{base} -> {name}"));
            Err(JsError::new_resolving_message(
                base,
                name,
                "module is not installed",
            ))
        }
    }
}

struct ClosedLoader {
    modules: BTreeMap<String, String>,
    denial: Arc<Mutex<Option<String>>>,
}

impl Loader for ClosedLoader {
    fn load<'js>(
        &mut self,
        ctx: &Ctx<'js>,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<Module<'js>> {
        if name == CAPABILITY_MODULE {
            return Module::declare(ctx.clone(), name, CAPABILITY_SOURCE);
        }
        let source = self.modules.get(name).ok_or_else(|| {
            *self.denial.lock().expect("module denial mutex poisoned") = Some(name.to_owned());
            JsError::new_loading_message(name, "module is not installed")
        })?;
        Module::declare(ctx.clone(), name, source.as_bytes())
    }
}

impl GuestSession {
    pub fn start(
        program: &GuestProgram,
        limits: ExecutionLimits,
        cancellation: CancellationToken,
    ) -> Result<Self, GuestError> {
        validate_program(program)?;
        validate_source_size(program, &limits)?;
        verify_engine_version()?;
        let _execution = execution_guard()?;
        if cancellation.is_cancelled() {
            return Err(GuestError::new(
                GuestErrorKind::Cancelled,
                "guest was cancelled before start",
            ));
        }

        let runtime =
            Runtime::new().map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
        runtime.set_memory_limit(limits.heap_bytes);
        runtime.set_max_stack_size(limits.stack_bytes);
        let turn_deadline = Arc::new(Mutex::new(Some(Instant::now() + limits.deadline)));
        let deadline_reached = Arc::new(AtomicBool::new(false));
        let interrupt_turn_deadline = Arc::clone(&turn_deadline);
        let interrupt_deadline_reached = Arc::clone(&deadline_reached);
        let interrupt_cancellation = cancellation.clone();
        runtime.set_interrupt_handler(Some(Box::new(move || {
            if interrupt_cancellation.is_cancelled() {
                return true;
            }
            let expired = interrupt_turn_deadline.lock().map_or(true, |deadline| {
                deadline.is_some_and(|deadline| Instant::now() >= deadline)
            });
            if expired {
                interrupt_deadline_reached.store(true, Ordering::Release);
            }
            expired
        })));

        let module_denial = Arc::new(Mutex::new(None));
        let terminal_error = Arc::new(Mutex::new(None));
        runtime.set_loader(
            ClosedResolver {
                module_names: program.modules.keys().cloned().collect(),
                denial: Arc::clone(&module_denial),
            },
            ClosedLoader {
                modules: program.modules.clone(),
                denial: Arc::clone(&module_denial),
            },
        );
        let context = Context::full(&runtime)
            .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
        let calls = Arc::new(Mutex::new(Vec::<GuestRpcCall>::new()));
        let sequence = Arc::new(AtomicU64::new(0));
        let call_count = Arc::new(AtomicUsize::new(0));
        let (namespace, evaluation) = context.with(|ctx| {
            install_guest_boundary(
                &ctx,
                Arc::clone(&calls),
                Arc::clone(&sequence),
                Arc::clone(&call_count),
                &limits,
                Arc::clone(&terminal_error),
            )?;
            let source = program
                .modules
                .get(&program.entry_module)
                .expect("validated entry module");
            let declared = Module::declare(
                ctx.clone(),
                program.entry_module.as_bytes(),
                source.as_bytes(),
            )
            .map_err(|error| {
                classify_execution_error(
                    error.to_string(),
                    Some(&error),
                    &module_denial,
                    &terminal_error,
                    &cancellation,
                    &deadline_reached,
                    &turn_deadline,
                )
            })?;
            let (module, evaluation) = declared.eval().map_err(|error| {
                classify_execution_error(
                    error.to_string(),
                    Some(&error),
                    &module_denial,
                    &terminal_error,
                    &cancellation,
                    &deadline_reached,
                    &turn_deadline,
                )
            })?;
            let namespace = module
                .namespace()
                .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
            Ok((
                Persistent::save(&ctx, namespace),
                Persistent::save(&ctx, evaluation),
            ))
        })?;
        drop(_execution);

        let mut session = Self {
            evaluation: Some(evaluation),
            namespace: Some(namespace),
            context,
            runtime,
            calls,
            pending_sequences: BTreeSet::new(),
            limits,
            cancellation,
            turn_deadline,
            deadline_reached,
            module_denial,
            terminal_error,
            state: GuestSessionState::Waiting {
                rpc_calls: Vec::new(),
            },
        };
        session.advance()?;
        Ok(session)
    }

    pub const fn state(&self) -> &GuestSessionState {
        &self.state
    }

    pub fn resolve(
        &mut self,
        sequence: u64,
        result: Result<JsonValue, JsonValue>,
    ) -> Result<(), GuestError> {
        if !self.pending_sequences.remove(&sequence) {
            return Err(GuestError::new(
                GuestErrorKind::GuestException,
                "unknown or already completed RPC sequence",
            ));
        }
        self.begin_turn();
        let (ok, payload) = match result {
            Ok(value) => (true, value),
            Err(error) => (false, error),
        };
        let payload = serde_json::to_string(&payload)
            .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
        let call_result = self.context.with(|ctx| {
            let receive = ctx
                .globals()
                .get::<_, Function>("__crystalReceive")
                .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
            receive
                .call::<_, ()>((sequence, ok, payload))
                .map_err(|error| guest_error(GuestErrorKind::GuestException, error))
        });
        call_result?;
        self.advance()
    }

    fn begin_turn(&self) {
        self.deadline_reached.store(false, Ordering::Release);
        *self
            .turn_deadline
            .lock()
            .expect("turn deadline mutex poisoned") = Some(Instant::now() + self.limits.deadline);
    }

    fn advance(&mut self) -> Result<(), GuestError> {
        let _execution = execution_guard()?;
        let mut pending_jobs = 0_usize;
        loop {
            if self.cancellation.is_cancelled() {
                return Err(GuestError::new(
                    GuestErrorKind::Cancelled,
                    "guest execution cancelled",
                ));
            }
            let evaluation_state = self.context.with(|ctx| {
                self.evaluation
                    .as_ref()
                    .expect("active session evaluation")
                    .clone()
                    .restore(&ctx)
                    .map(|promise| promise.state())
                    .map_err(|error| guest_error(GuestErrorKind::GuestException, error))
            })?;
            match evaluation_state {
                PromiseState::Resolved => break,
                PromiseState::Rejected => {
                    let message = self.rejection_message();
                    return Err(self.classify(message, None));
                }
                PromiseState::Pending => {}
            }
            if !self.runtime.is_job_pending() {
                break;
            }
            if pending_jobs >= self.limits.pending_jobs {
                return Err(GuestError::new(
                    GuestErrorKind::PendingJobLimitExceeded,
                    "guest pending-job count exceeds the configured per-turn limit",
                ));
            }
            pending_jobs += 1;
            // rquickjs only drains the whole job queue; one job per step keeps the
            // pending-job budget and the deadline checked between jobs.
            let failure = self.context.with(|ctx| {
                let mut job_ctx = std::ptr::null_mut();
                // SAFETY: `with` holds the runtime lock for the call, and the
                // guest's single context outlives it.
                let status = unsafe {
                    rquickjs::qjs::JS_ExecutePendingJob(
                        rquickjs::qjs::JS_GetRuntime(ctx.as_raw().as_ptr()),
                        &mut job_ctx,
                    )
                };
                (status < 0).then(|| caught_exception_message(&ctx))
            });
            if let Some(message) = failure {
                return Err(self.classify(message, None));
            }
            if self.deadline_reached.load(Ordering::Acquire) {
                return Err(self.classify("guest execution deadline exceeded", None));
            }
        }

        *self
            .turn_deadline
            .lock()
            .expect("turn deadline mutex poisoned") = None;
        let rpc_calls: Vec<JsonValue> = self
            .calls
            .lock()
            .expect("RPC collector mutex poisoned")
            .drain(..)
            .map(|call| {
                self.pending_sequences.insert(call.sequence);
                serde_json::to_value(call).expect("GuestRpcCall is serializable")
            })
            .collect();
        let resolved = self.context.with(|ctx| {
            self.evaluation
                .as_ref()
                .expect("active session evaluation")
                .clone()
                .restore(&ctx)
                .map(|promise| promise.state() == PromiseState::Resolved)
                .map_err(|error| guest_error(GuestErrorKind::GuestException, error))
        })?;
        if !resolved {
            if rpc_calls.is_empty() && self.pending_sequences.is_empty() {
                return Err(GuestError::new(
                    GuestErrorKind::GuestException,
                    "guest promise cannot make progress",
                ));
            }
            self.state = GuestSessionState::Waiting { rpc_calls };
            return Ok(());
        }

        let namespace = self.namespace.take().expect("active session namespace");
        let result = self.context.with(|ctx| {
            let namespace = namespace
                .restore(&ctx)
                .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
            serialize_result(&ctx, &namespace, self.limits.result_bytes)
        })?;
        self.evaluation.take();
        self.state = GuestSessionState::Completed { result, rpc_calls };
        Ok(())
    }

    fn classify(&self, message: impl Into<String>, js_error: Option<&JsError>) -> GuestError {
        classify_execution_error(
            message.into(),
            js_error,
            &self.module_denial,
            &self.terminal_error,
            &self.cancellation,
            &self.deadline_reached,
            &self.turn_deadline,
        )
    }

    fn rejection_message(&self) -> String {
        self.context.with(|ctx| {
            let promise = match self
                .evaluation
                .as_ref()
                .expect("active session evaluation")
                .clone()
                .restore(&ctx)
            {
                Ok(promise) => promise,
                Err(error) => return error.to_string(),
            };
            let Some(Err(_)) = promise.result::<()>() else {
                return "guest module evaluation rejected".into();
            };
            caught_exception_message(&ctx)
        })
    }
}

fn caught_exception_message(ctx: &Ctx<'_>) -> String {
    let caught = ctx.catch();
    caught
        .as_object()
        .and_then(|object| Exception::from_object(object.clone()))
        .and_then(|exception| exception.message())
        .unwrap_or_else(|| "guest module evaluation rejected".into())
}

fn execution_guard() -> Result<std::sync::MutexGuard<'static, ()>, GuestError> {
    GUEST_EXECUTION.lock().map_err(|_| {
        GuestError::new(
            GuestErrorKind::GuestException,
            "guest execution lock was poisoned",
        )
    })
}

fn serialize_result<'js>(
    ctx: &Ctx<'js>,
    namespace: &Object<'js>,
    result_limit: usize,
) -> Result<JsonValue, GuestError> {
    let value = namespace
        .get::<_, Value>("default")
        .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
    let serialized = ctx
        .json_stringify(value)
        .map_err(|error| guest_error(GuestErrorKind::ResultNotSerializable, error))?
        .ok_or_else(|| {
            GuestError::new(
                GuestErrorKind::ResultNotSerializable,
                "default export is not JSON serializable",
            )
        })?
        .to_string()
        .map_err(|error| guest_error(GuestErrorKind::ResultNotSerializable, error))?;
    if serialized.len() > result_limit {
        return Err(GuestError::new(
            GuestErrorKind::ResultTooLarge,
            format!(
                "result is {} bytes; limit is {result_limit}",
                serialized.len()
            ),
        ));
    }
    serde_json::from_str(&serialized)
        .map_err(|error| GuestError::new(GuestErrorKind::ResultNotSerializable, error.to_string()))
}

fn install_guest_boundary(
    ctx: &Ctx<'_>,
    calls: Arc<Mutex<Vec<GuestRpcCall>>>,
    sequence: Arc<AtomicU64>,
    call_count: Arc<AtomicUsize>,
    limits: &ExecutionLimits,
    terminal_error: Arc<Mutex<Option<GuestErrorKind>>>,
) -> Result<(), GuestError> {
    let rpc_frame_bytes = limits.rpc_frame_bytes;
    let rpc_call_limit = limits.rpc_calls;
    let emit = Function::new(
        ctx.clone(),
        move |ctx: Ctx<'_>, method: String, payload: String| -> rquickjs::Result<u64> {
            if call_count.fetch_add(1, Ordering::AcqRel) >= rpc_call_limit {
                *terminal_error
                    .lock()
                    .expect("terminal error mutex poisoned") =
                    Some(GuestErrorKind::RpcCallLimitExceeded);
                return Err(Exception::throw_message(
                    &ctx,
                    "RPC call count exceeds the configured limit",
                ));
            }
            let payload = serde_json::from_str(&payload).map_err(|_| {
                Exception::throw_message(&ctx, "RPC payload must be JSON serializable")
            })?;
            let sequence = sequence.fetch_add(1, Ordering::AcqRel);
            let call = GuestRpcCall {
                sequence,
                method,
                payload,
            };
            let frame_bytes = serde_json::to_vec(&call)
                .map_err(|_| Exception::throw_message(&ctx, "RPC frame serialization failed"))?
                .len();
            if frame_bytes > rpc_frame_bytes {
                *terminal_error
                    .lock()
                    .expect("terminal error mutex poisoned") =
                    Some(GuestErrorKind::RpcFrameTooLarge);
                return Err(Exception::throw_message(
                    &ctx,
                    "RPC frame exceeds the configured limit",
                ));
            }
            calls
                .lock()
                .expect("RPC collector mutex poisoned")
                .push(call);
            Ok(sequence)
        },
    )
    .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
    ctx.globals()
        .set("__crystalRpc", emit)
        .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
    ctx.eval::<(), _>(REMOVE_AMBIENT_AUTHORITY)
        .map_err(|error| guest_error(GuestErrorKind::GuestException, error))
}

fn validate_source_size(
    program: &GuestProgram,
    limits: &ExecutionLimits,
) -> Result<(), GuestError> {
    let bytes = program
        .modules
        .iter()
        .try_fold(0_usize, |total, (name, source)| {
            total.checked_add(name.len())?.checked_add(source.len())
        })
        .ok_or_else(|| {
            GuestError::new(GuestErrorKind::SourceTooLarge, "source byte count overflow")
        })?;
    if bytes > limits.source_bytes {
        return Err(GuestError::new(
            GuestErrorKind::SourceTooLarge,
            format!("source is {bytes} bytes; limit is {}", limits.source_bytes),
        ));
    }
    Ok(())
}

fn validate_program(program: &GuestProgram) -> Result<(), GuestError> {
    if !is_canonical_module_name(&program.entry_module)
        || !program.modules.contains_key(&program.entry_module)
    {
        return Err(GuestError::new(
            GuestErrorKind::InvalidProgram,
            "entry module must be a canonical installed path",
        ));
    }
    if program
        .modules
        .keys()
        .any(|name| !is_canonical_module_name(name))
    {
        return Err(GuestError::new(
            GuestErrorKind::InvalidProgram,
            "module names must be canonical relative paths",
        ));
    }
    Ok(())
}

fn is_canonical_module_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('/')
        && !name.contains('\\')
        && !name.contains('\0')
        && name
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}

fn resolve_module_name(base: &str, specifier: &str) -> Option<String> {
    if !specifier.starts_with('.') {
        return is_canonical_module_name(specifier).then(|| specifier.to_owned());
    }
    let mut parts: Vec<&str> = base.split('/').collect();
    parts.pop();
    for part in specifier.split('/') {
        match part {
            "." | "" => {}
            ".." => {
                parts.pop()?;
            }
            value if value.contains('\\') || value.contains('\0') => return None,
            value => parts.push(value),
        }
    }
    let resolved = parts.join("/");
    is_canonical_module_name(&resolved).then_some(resolved)
}

fn verify_engine_version() -> Result<(), GuestError> {
    let actual = unsafe { CStr::from_ptr(rquickjs::qjs::JS_GetVersion()) }
        .to_str()
        .map_err(|error| GuestError::new(GuestErrorKind::EngineMismatch, error.to_string()))?;
    let expected = ENGINE_VERSION
        .strip_prefix("QuickJS-NG ")
        .expect("constant prefix");
    if actual == expected {
        Ok(())
    } else {
        Err(GuestError::new(
            GuestErrorKind::EngineMismatch,
            format!("compiled engine is {actual}, expected {expected}"),
        ))
    }
}

fn classify_execution_error(
    message: String,
    js_error: Option<&JsError>,
    denial: &Mutex<Option<String>>,
    terminal: &Mutex<Option<GuestErrorKind>>,
    cancellation: &CancellationToken,
    deadline_reached: &AtomicBool,
    turn_deadline: &Mutex<Option<Instant>>,
) -> GuestError {
    if turn_deadline
        .lock()
        .is_ok_and(|deadline| deadline.is_some_and(|deadline| Instant::now() >= deadline))
    {
        deadline_reached.store(true, Ordering::Release);
    }
    if let Some(module) = denial.lock().expect("module denial mutex poisoned").take() {
        return GuestError::new(GuestErrorKind::ModuleDenied, module);
    }
    if let Some(kind) = terminal
        .lock()
        .expect("terminal error mutex poisoned")
        .take()
    {
        return GuestError::new(kind, message);
    }
    if cancellation.is_cancelled() {
        return GuestError::new(GuestErrorKind::Cancelled, "guest execution cancelled");
    }
    if deadline_reached.load(Ordering::Acquire) {
        return GuestError::new(
            GuestErrorKind::DeadlineExceeded,
            "guest execution deadline exceeded",
        );
    }
    if js_error.is_some_and(|error| matches!(error, JsError::Allocation)) {
        return GuestError::new(GuestErrorKind::MemoryLimitExceeded, message);
    }
    let normalized = message.to_ascii_lowercase();
    if normalized.contains("out of memory") {
        return GuestError::new(GuestErrorKind::MemoryLimitExceeded, message);
    }
    if normalized.contains("stack overflow")
        || normalized.contains("maximum call stack size exceeded")
    {
        return GuestError::new(GuestErrorKind::StackLimitExceeded, message);
    }
    GuestError::new(GuestErrorKind::GuestException, message)
}

fn guest_error(kind: GuestErrorKind, error: impl std::fmt::Display) -> GuestError {
    GuestError::new(kind, error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_resolution_never_escapes_the_artifact() {
        assert_eq!(
            resolve_module_name("src/main.js", "./value.js"),
            Some("src/value.js".into())
        );
        assert_eq!(
            resolve_module_name("src/main.js", "../value.js"),
            Some("value.js".into())
        );
        assert_eq!(resolve_module_name("main.js", "../value.js"), None);
        assert_eq!(resolve_module_name("main.js", "/value.js"), None);
    }
}
