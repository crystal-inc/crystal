use std::collections::BTreeMap;

use glaze_plugin_runtime_native::{
    ENGINE_VERSION, ExecutionLimits, GuestErrorKind, GuestExecutionRequest, GuestProgram,
    WireExecutionLimits, execute_guest, execute_wire,
};
use pretty_assertions::assert_eq;
use serde_json::json;

fn program(entry: &str) -> GuestProgram {
    GuestProgram {
        entry_module: "main.js".into(),
        modules: BTreeMap::from([("main.js".into(), entry.into())]),
    }
}

#[test]
fn wire_entry_uses_the_same_guest_contract() {
    let request = serde_json::to_vec(&GuestExecutionRequest {
        program: program("export default 7;"),
        limits: WireExecutionLimits::from(&ExecutionLimits::default()),
    })
    .unwrap();
    let response: serde_json::Value = serde_json::from_slice(&execute_wire(&request)).unwrap();
    assert_eq!(
        response,
        json!({ "status": "ok", "result": 7, "rpcCalls": [] })
    );

    let invalid = serde_json::to_vec(&GuestExecutionRequest {
        program: program("export default 7;"),
        limits: WireExecutionLimits {
            deadline_ms: 0,
            ..WireExecutionLimits::from(&ExecutionLimits::default())
        },
    })
    .unwrap();
    let response: serde_json::Value = serde_json::from_slice(&execute_wire(&invalid)).unwrap();
    assert_eq!(response["kind"], "InvalidLimits");
}

#[test]
fn executes_ecmascript_and_reports_the_pinned_engine() {
    assert_eq!(ENGINE_VERSION, "QuickJS-NG 0.15.1");
    let output = execute_guest(&program(
        "export default { sum: [1, 2, 3].reduce((a, b) => a + b, 0), unicode: 'Zażółć' };",
    ))
    .unwrap();

    assert_eq!(output.result, json!({ "sum": 6, "unicode": "Zażółć" }));
    assert!(output.rpc_calls.is_empty());
}

#[test]
fn resolves_only_installed_modules_and_the_virtual_capability_module() {
    let output = execute_guest(&GuestProgram {
        entry_module: "src/main.js".into(),
        modules: BTreeMap::from([
            (
                "src/main.js".into(),
                "import { value } from './value.js'; import { rpc } from '@glaze/plugin'; rpc('document.read', { id: 'n1' }); export default value;".into(),
            ),
            ("src/value.js".into(), "export const value = 42;".into()),
        ]),
    })
    .unwrap();

    assert_eq!(output.result, json!(42));
    assert_eq!(
        output.rpc_calls,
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
    let output = execute_guest(&program(
        "export default { process: typeof process, fetch: typeof fetch, window: typeof window, document: typeof document, require: typeof require, date: typeof Date, random: typeof Math.random };",
    ))
    .unwrap();

    assert_eq!(
        output.result,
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

    let output = execute_guest(&program(
        "import { rpc } from '@glaze/plugin'; rpc('a', { n: 1 }); rpc('b', [2]); export default null;",
    ))
    .unwrap();
    assert_eq!(
        output.rpc_calls,
        vec![
            json!({ "sequence": 0, "method": "a", "payload": { "n": 1 } }),
            json!({ "sequence": 1, "method": "b", "payload": [2] }),
        ]
    );
}
