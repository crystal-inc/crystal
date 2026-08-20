use std::{
    collections::BTreeMap,
    thread,
    time::{Duration, Instant},
};

use crystal_plugin_runtime_native::{
    CancellationToken, ExecutionLimits, GuestError, GuestErrorKind, GuestProgram, GuestSession,
};

fn program(source: &str) -> GuestProgram {
    GuestProgram {
        entry_module: "main.js".into(),
        modules: BTreeMap::from([("main.js".into(), source.into())]),
    }
}

fn limits() -> ExecutionLimits {
    ExecutionLimits {
        source_bytes: 64 * 1024,
        result_bytes: 8 * 1024,
        rpc_frame_bytes: 4 * 1024,
        rpc_calls: 32,
        pending_jobs: 64,
        heap_bytes: 4 * 1024 * 1024,
        stack_bytes: 256 * 1024,
        deadline: Duration::from_millis(100),
    }
}

fn execute_guest_with_limits(
    program: &GuestProgram,
    limits: &ExecutionLimits,
    cancellation: CancellationToken,
) -> Result<GuestSession, GuestError> {
    GuestSession::start(program, limits.clone(), cancellation)
}

#[test]
fn rejects_source_result_and_rpc_frames_over_the_policy() {
    let mut policy = limits();
    policy.source_bytes = 16;
    assert_eq!(
        execute_guest_with_limits(
            &program("export default 'too long';"),
            &policy,
            CancellationToken::new()
        )
        .unwrap_err()
        .kind(),
        GuestErrorKind::SourceTooLarge,
    );

    let mut policy = limits();
    policy.result_bytes = 8;
    assert_eq!(
        execute_guest_with_limits(
            &program("export default 'a'.repeat(100);"),
            &policy,
            CancellationToken::new()
        )
        .unwrap_err()
        .kind(),
        GuestErrorKind::ResultTooLarge,
    );

    let mut policy = limits();
    policy.rpc_frame_bytes = 24;
    assert_eq!(
        execute_guest_with_limits(
            &program("import { rpc } from '@crystal/plugin'; rpc('write', { value: 'a'.repeat(100) }); export default null;"),
            &policy,
            CancellationToken::new(),
        ).unwrap_err().kind(),
        GuestErrorKind::RpcFrameTooLarge,
    );
}

#[test]
fn interrupts_infinite_work_at_the_deadline() {
    for source in [
        "while (true) {} export default null;",
        "const input = 'a'.repeat(100000) + '!'; /^(a+)+$/.test(input); export default null;",
    ] {
        let started = Instant::now();
        let error =
            execute_guest_with_limits(&program(source), &limits(), CancellationToken::new())
                .unwrap_err();
        assert_eq!(
            error.kind(),
            GuestErrorKind::DeadlineExceeded,
            "source: {source}\n{error}"
        );
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    let microtask_storm = execute_guest_with_limits(
        &program(
            "await new Promise(() => { const loop = () => Promise.resolve().then(loop); loop(); }); export default null;",
        ),
        &limits(),
        CancellationToken::new(),
    )
    .unwrap_err();
    assert_eq!(
        microtask_storm.kind(),
        GuestErrorKind::PendingJobLimitExceeded,
        "{microtask_storm}"
    );
}

#[test]
fn explicit_cancel_interrupts_running_guest() {
    let cancellation = CancellationToken::new();
    let worker_token = cancellation.clone();
    let handle = thread::spawn(move || {
        execute_guest_with_limits(
            &program("while (true) {} export default null;"),
            &ExecutionLimits {
                deadline: Duration::from_secs(5),
                ..limits()
            },
            worker_token,
        )
        .map(|_| ())
    });
    thread::sleep(Duration::from_millis(20));
    cancellation.cancel();
    assert_eq!(
        handle.join().unwrap().unwrap_err().kind(),
        GuestErrorKind::Cancelled
    );
}

#[test]
fn bounds_heap_stack_and_rpc_floods() {
    let heap = execute_guest_with_limits(
        &program("const values = []; while (true) values.push(new ArrayBuffer(65536)); export default null;"),
        &limits(),
        CancellationToken::new(),
    ).unwrap_err();
    assert!(
        matches!(
            heap.kind(),
            GuestErrorKind::MemoryLimitExceeded | GuestErrorKind::DeadlineExceeded
        ),
        "{heap}",
    );

    let stack = execute_guest_with_limits(
        &program("function recurse() { return recurse(); } recurse(); export default null;"),
        &limits(),
        CancellationToken::new(),
    )
    .unwrap_err();
    assert_eq!(stack.kind(), GuestErrorKind::StackLimitExceeded, "{stack}");

    let flood = execute_guest_with_limits(
        &program("import { rpc } from '@crystal/plugin'; for (let i = 0; i < 100; i++) rpc('event', i); export default null;"),
        &limits(),
        CancellationToken::new(),
    ).unwrap_err();
    assert_eq!(
        flood.kind(),
        GuestErrorKind::RpcCallLimitExceeded,
        "{flood}"
    );
}

#[test]
fn repeated_start_and_cancel_releases_each_runtime() {
    for _ in 0..50 {
        let cancellation = CancellationToken::new();
        cancellation.cancel();
        assert_eq!(
            execute_guest_with_limits(&program("export default null;"), &limits(), cancellation,)
                .unwrap_err()
                .kind(),
            GuestErrorKind::Cancelled,
        );
    }
}
