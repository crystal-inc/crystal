use std::{
    collections::{BTreeMap, BTreeSet},
    ffi::CStr,
    sync::{Arc, Mutex},
};

use rquickjs::{
    CatchResultExt, Context, Ctx, Error as JsError, Function, Module, Runtime, Value,
    loader::{ImportAttributes, Loader, Resolver},
};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use thiserror::Error;

use crate::{ENGINE_VERSION, rpc::GuestRpcCall};

const CAPABILITY_MODULE: &str = "@glaze/plugin";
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
    ModuleDenied,
    GuestException,
    ResultNotSerializable,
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
    validate_program(program)?;
    verify_engine_version()?;

    let runtime =
        Runtime::new().map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
    let names = program.modules.keys().cloned().collect();
    let module_denial = Arc::new(Mutex::new(None));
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
        install_guest_boundary(&ctx, Arc::clone(&calls))?;
        let source = program
            .modules
            .get(&program.entry_module)
            .expect("validated entry module");
        let declared = Module::declare(
            ctx.clone(),
            program.entry_module.as_bytes(),
            source.as_bytes(),
        )
        .map_err(|error| classify_module_or_guest_error(error, &module_denial))?;
        let (module, promise) = declared
            .eval()
            .map_err(|error| classify_module_or_guest_error(error, &module_denial))?;
        promise.finish::<()>().catch(&ctx).map_err(|error| {
            if let Some(module) = module_denial
                .lock()
                .expect("module denial mutex poisoned")
                .take()
            {
                GuestError::new(GuestErrorKind::ModuleDenied, module)
            } else {
                GuestError::new(GuestErrorKind::GuestException, error.to_string())
            }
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
) -> Result<(), GuestError> {
    let emit = Function::new(ctx.clone(), move |method: String, payload: String| {
        let payload = serde_json::from_str(&payload).unwrap_or(JsonValue::Null);
        let mut calls = calls.lock().expect("RPC collector mutex poisoned");
        let sequence = calls.len() as u64;
        calls.push(GuestRpcCall {
            sequence,
            method,
            payload,
        });
    })
    .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
    ctx.globals()
        .set("__glazeRpc", emit)
        .map_err(|error| guest_error(GuestErrorKind::GuestException, error))?;
    ctx.eval::<(), _>(REMOVE_AMBIENT_AUTHORITY)
        .map_err(|error| guest_error(GuestErrorKind::GuestException, error))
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

fn classify_module_or_guest_error(error: JsError, denial: &Mutex<Option<String>>) -> GuestError {
    let message = error.to_string();
    if let Some(module) = denial.lock().expect("module denial mutex poisoned").take() {
        GuestError::new(GuestErrorKind::ModuleDenied, module)
    } else {
        GuestError::new(GuestErrorKind::GuestException, message)
    }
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
