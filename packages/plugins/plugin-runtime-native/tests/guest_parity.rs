use std::collections::BTreeMap;

use crystal_plugin_runtime_native::{
    ENGINE_VERSION, ExecutionLimits, GuestError, GuestErrorKind, GuestProgram, GuestSession,
    GuestSessionRequest, GuestSessionState, WireExecutionLimits, execute_session_wire,
};
use pretty_assertions::assert_eq;
use serde_json::json;

fn program(entry: &str) -> GuestProgram {
    GuestProgram {
        entry_module: "main.js".into(),
        modules: BTreeMap::from([("main.js".into(), entry.into())]),
    }
}

fn execute_guest(
    program: &GuestProgram,
) -> Result<(serde_json::Value, Vec<serde_json::Value>), GuestError> {
    let session = GuestSession::start(program, ExecutionLimits::default(), Default::default())?;
    match session.state() {
        GuestSessionState::Completed { result, rpc_calls } => {
            Ok((result.clone(), rpc_calls.clone()))
        }
        GuestSessionState::Waiting { .. } => {
            panic!("test guest unexpectedly waits for a host response")
        }
    }
}

#[test]
fn session_wire_rejects_invalid_limits() {
    let request = serde_json::to_vec(&GuestSessionRequest::Start {
        program: program("export default 7;"),
        limits: WireExecutionLimits {
            deadline_ms: 0,
            ..WireExecutionLimits::from(&ExecutionLimits::default())
        },
    })
    .unwrap();
    let response: serde_json::Value =
        serde_json::from_slice(&execute_session_wire(&request)).unwrap();
    assert_eq!(response["kind"], "InvalidLimits");
}

#[test]
fn executes_ecmascript_and_reports_the_pinned_engine() {
    assert_eq!(ENGINE_VERSION, "QuickJS-NG 0.18.0");
    let (result, rpc_calls) = execute_guest(&program(
        "export default { sum: [1, 2, 3].reduce((a, b) => a + b, 0), unicode: 'Zażółć' };",
    ))
    .unwrap();

    assert_eq!(result, json!({ "sum": 6, "unicode": "Zażółć" }));
    assert!(rpc_calls.is_empty());
}

#[test]
fn resolves_only_installed_modules_and_the_virtual_capability_module() {
    let (result, rpc_calls) = execute_guest(&GuestProgram {
        entry_module: "src/main.js".into(),
        modules: BTreeMap::from([
            (
                "src/main.js".into(),
                "import { value } from './value.js'; import { rpc } from '@crystal/plugin'; rpc('document.read', { id: 'n1' }); export default value;".into(),
            ),
            ("src/value.js".into(), "export const value = 42;".into()),
        ]),
    })
    .unwrap();

    assert_eq!(result, json!(42));
    assert_eq!(
        rpc_calls,
        vec![json!({
            "sequence": 0,
            "method": "document.read",
            "payload": { "id": "n1" }
        })]
    );

    let error = execute_guest(&program(
        "import value from 'not-installed'; export default value;",
    ))
    .unwrap_err();
    assert_eq!(error.kind(), GuestErrorKind::ModuleDenied, "{error}");
}

#[test]
fn provides_no_ambient_host_authority() {
    let (result, _) = execute_guest(&program(
        "export default { process: typeof process, fetch: typeof fetch, window: typeof window, document: typeof document, require: typeof require, date: typeof Date, random: typeof Math.random };",
    ))
    .unwrap();

    assert_eq!(
        result,
        json!({
            "process": "undefined",
            "fetch": "undefined",
            "window": "undefined",
            "document": "undefined",
            "require": "undefined",
            "date": "undefined",
            "random": "undefined"
        })
    );
}

#[test]
fn rejects_non_json_results_and_keeps_rpc_framing_deterministic() {
    let cyclic = execute_guest(&program(
        "const value = {}; value.self = value; export default value;",
    ))
    .unwrap_err();
    assert_eq!(cyclic.kind(), GuestErrorKind::ResultNotSerializable);

    let (_, rpc_calls) = execute_guest(&program(
        "import { rpc } from '@crystal/plugin'; rpc('a', { n: 1 }); rpc('b', [2]); export default null;",
    ))
    .unwrap();
    assert_eq!(
        rpc_calls,
        vec![
            json!({ "sequence": 0, "method": "a", "payload": { "n": 1 } }),
            json!({ "sequence": 1, "method": "b", "payload": [2] }),
        ]
    );
}

#[test]
fn long_lived_guest_resumes_top_level_await_after_a_host_response() {
    let mut session = GuestSession::start(
        &program(
            "import { rpc } from '@crystal/plugin'; const value = await rpc('document.read', { id: 'n1' }); export default { value };",
        ),
        ExecutionLimits::default(),
        Default::default(),
    )
    .unwrap();

    assert_eq!(
        session.state(),
        &GuestSessionState::Waiting {
            rpc_calls: vec![json!({
                "sequence": 0,
                "method": "document.read",
                "payload": { "id": "n1" }
            })],
        }
    );

    session
        .resolve(0, Ok(json!({ "name": "Rectangle" })))
        .unwrap();
    assert_eq!(
        session.state(),
        &GuestSessionState::Completed {
            result: json!({ "value": { "name": "Rectangle" } }),
            rpc_calls: vec![],
        }
    );
}

#[test]
fn session_wire_preserves_the_guest_between_messages() {
    let start = serde_json::to_vec(&GuestSessionRequest::Start {
        program: program(
            "import { rpc } from '@crystal/plugin'; export default await rpc('storage.get', { key: 'x' });",
        ),
        limits: WireExecutionLimits::from(&ExecutionLimits::default()),
    })
    .unwrap();
    let started: serde_json::Value = serde_json::from_slice(&execute_session_wire(&start)).unwrap();
    assert_eq!(started["status"], "waiting");
    assert_eq!(started["rpcCalls"][0]["sequence"], 0);

    let resolve = serde_json::to_vec(&GuestSessionRequest::Resolve {
        sequence: 0,
        ok: true,
        payload: json!("stored-value"),
    })
    .unwrap();
    let completed: serde_json::Value =
        serde_json::from_slice(&execute_session_wire(&resolve)).unwrap();
    assert_eq!(
        completed,
        json!({ "status": "completed", "result": "stored-value", "rpcCalls": [] })
    );

    let stop = serde_json::to_vec(&GuestSessionRequest::Stop).unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&execute_session_wire(&stop)).unwrap(),
        json!({ "status": "stopped" })
    );
}
