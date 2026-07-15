use std::{
    collections::{BTreeMap, BTreeSet},
    ffi::CStr,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Instant,
};

use rquickjs::{
    CatchResultExt, Context, Ctx, Error as JsError, Exception, Function, Module, Runtime, Value,
    loader::{ImportAttributes, Loader, Resolver},
};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use thiserror::Error;

use crate::{CancellationToken, ENGINE_VERSION, ExecutionLimits, rpc::GuestRpcCall};

const CAPABILITY_MODULE: &str = "@glaze/plugin";
/// One helper process owns one guest execution lane. Plugin concurrency is
/// process-level; the non-parallel QuickJS build is never entered concurrently.
static GUEST_EXECUTION: Mutex<()> = Mutex::new(());
const CAPABILITY_SOURCE: &str = r#"
export function rpc(method, payload) {
  if (typeof method !== 'string' || method.length === 0) {
    throw new TypeError('rpc method must be a non-empty string');
  }
  globalThis.__glazeRpc(method, JSON.stringify(payload));
}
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
pub struct GuestOutput {
    pub result: JsonValue,
    pub rpc_calls: Vec<JsonValue>,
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

pub fn execute_guest(program: &GuestProgram) -> Result<GuestOutput, GuestError> {
    execute_guest_with_limits(
        program,
        &ExecutionLimits::default(),
        CancellationToken::new(),
    )
}

pub fn execute_guest_with_limits(
    program: &GuestProgram,
    limits: &ExecutionLimits,
    cancellation: CancellationToken,
) -> Result<GuestOutput, GuestError> {
    validate_program(program)?;
    validate_source_size(program, limits)?;
    verify_engine_version()?;
    let _execution = GUEST_EXECUTION.lock().map_err(|_| {
        GuestError::new(
            GuestErrorKind::GuestException,
            "guest execution lock was poisoned",
        )
    })?;

    let runtime =
        Runtime::new().map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
    runtime.set_memory_limit(limits.heap_bytes);
    runtime.set_max_stack_size(limits.stack_bytes);
    let deadline_reached = Arc::new(AtomicBool::new(false));
    let interrupt_deadline = Arc::clone(&deadline_reached);
    let interrupt_cancellation = cancellation.clone();
    let started = Instant::now();
    let deadline = limits.deadline;
    runtime.set_interrupt_handler(Some(Box::new(move || {
        if interrupt_cancellation.is_cancelled() {
            return true;
        }
        if started.elapsed() >= deadline {
            interrupt_deadline.store(true, Ordering::Release);
            return true;
        }
        false
    })));
    let names = program.modules.keys().cloned().collect();
    let module_denial = Arc::new(Mutex::new(None));
    let terminal_error = Arc::new(Mutex::new(None));
    runtime.set_loader(
        ClosedResolver {
            module_names: names,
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

    context.with(|ctx| {
        if cancellation.is_cancelled() {
            return Err(GuestError::new(
                GuestErrorKind::Cancelled,
                "guest was cancelled before start",
            ));
        }
        install_guest_boundary(
            &ctx,
            Arc::clone(&calls),
            limits,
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
            )
        })?;
        let (module, promise) = declared.eval().map_err(|error| {
            classify_execution_error(
                error.to_string(),
                Some(&error),
                &module_denial,
                &terminal_error,
                &cancellation,
                &deadline_reached,
            )
        })?;
        promise.finish::<()>().catch(&ctx).map_err(|error| {
            classify_execution_error(
                error.to_string(),
                None,
                &module_denial,
                &terminal_error,
                &cancellation,
                &deadline_reached,
            )
        })?;
        let value = module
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
            })?;
        let serialized = serialized
            .to_string()
            .map_err(|error| guest_error(GuestErrorKind::ResultNotSerializable, error))?;
        if serialized.len() > limits.result_bytes {
            return Err(GuestError::new(
                GuestErrorKind::ResultTooLarge,
                format!(
                    "result is {} bytes; limit is {}",
                    serialized.len(),
                    limits.result_bytes
                ),
            ));
        }
        let result = serde_json::from_str(&serialized).map_err(|error| {
            GuestError::new(GuestErrorKind::ResultNotSerializable, error.to_string())
        })?;
        let rpc_calls = calls
            .lock()
            .expect("RPC collector mutex poisoned")
            .iter()
            .map(|call| serde_json::to_value(call).expect("GuestRpcCall is serializable"))
            .collect();
        Ok(GuestOutput { result, rpc_calls })
    })
}

fn install_guest_boundary(
    ctx: &Ctx<'_>,
    calls: Arc<Mutex<Vec<GuestRpcCall>>>,
    limits: &ExecutionLimits,
    terminal_error: Arc<Mutex<Option<GuestErrorKind>>>,
) -> Result<(), GuestError> {
    let rpc_frame_bytes = limits.rpc_frame_bytes;
    let rpc_call_limit = limits.rpc_calls;
    let emit = Function::new(
        ctx.clone(),
        move |ctx: Ctx<'_>, method: String, payload: String| -> rquickjs::Result<()> {
            let mut calls = calls.lock().expect("RPC collector mutex poisoned");
            if calls.len() >= rpc_call_limit {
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
            let sequence = calls.len() as u64;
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
            calls.push(call);
            Ok(())
        },
    )
    .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
    ctx.globals()
        .set("__glazeRpc", emit)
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
) -> GuestError {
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
