use super::registry::{
    program_refusal_reason, DetachedHost, DetachedHostCancellation, DetachedRenderSessionRegistry,
    ProgramRegistration, SessionPhase, ShutdownCoordinatorPhase, BACKGROUND_UNREADY, CANCELLED,
    HOST_DEAD, INVALID_PAYLOAD, LIMIT, MAX_PROGRAM_DEFINITION_BYTES,
    MAX_PROGRAM_REFUSAL_REASON_CHARS, RESOURCE_BUSY, SESSION_CAP, SHUTDOWN, UNKNOWN_SESSION,
};
use super::wire::{preflight_bulk_delta, validate_resize, validate_settle_budget};
use render_core::native_api::{RenderSettleEvidence, RenderSettleStatus};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// A recorded `register_font`: family id, face id, TTF bytes, weight, style, flags.
type FontRegistration = (u32, u32, Vec<u8>, u32, u8, u8);

const WIRE_FIXTURE: &str = include_str!("../../../fixtures/detached-renderer-wire-v2.json");

fn wire_fixture() -> serde_json::Value {
    serde_json::from_str(WIRE_FIXTURE).expect("valid shared wire fixture")
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Default)]
struct Gate {
    entered: AtomicUsize,
    open: Mutex<bool>,
    wake: Condvar,
}

impl Gate {
    fn wait(&self) {
        self.entered.fetch_add(1, Ordering::SeqCst);
        let mut open = lock(&self.open);
        while !*open {
            open = self
                .wake
                .wait(open)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }

    fn release(&self) {
        *lock(&self.open) = true;
        self.wake.notify_all();
    }

    fn await_entered(&self, count: usize) {
        let deadline = Instant::now() + Duration::from_secs(2);
        while self.entered.load(Ordering::SeqCst) < count {
            assert!(Instant::now() < deadline, "gate was not entered");
            thread::yield_now();
        }
    }
}

#[derive(Clone)]
struct FakeCancellation {
    id: usize,
    cancelled: Arc<AtomicBool>,
    barriers: Arc<AtomicUsize>,
    events: Arc<Mutex<Vec<String>>>,
    barrier_gate: Option<Arc<Gate>>,
    panic_cancel: Arc<AtomicBool>,
    panic_barrier: Arc<AtomicBool>,
}

impl DetachedHostCancellation for FakeCancellation {
    fn request_cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        lock(&self.events).push(format!("cancel:{}", self.id));
        assert!(
            !self.panic_cancel.swap(false, Ordering::SeqCst),
            "injected cancel panic"
        );
    }

    fn wait_until_quiescent(&self) {
        assert!(self.cancelled.load(Ordering::SeqCst));
        lock(&self.events).push(format!("barrier:{}", self.id));
        self.barriers.fetch_add(1, Ordering::SeqCst);
        if let Some(gate) = &self.barrier_gate {
            gate.wait();
        }
        assert!(
            !self.panic_barrier.swap(false, Ordering::SeqCst),
            "injected barrier panic"
        );
    }
}

struct FakeHost {
    id: usize,
    cancellation: FakeCancellation,
    calls: Arc<AtomicUsize>,
    registrations: Arc<AtomicUsize>,
    font_registrations: Arc<Mutex<Vec<FontRegistration>>>,
    program_registrations: Arc<Mutex<Vec<Vec<u8>>>>,
    refuse_programs: Arc<Mutex<Option<String>>>,
    registration_gate: Option<Arc<Gate>>,
    fail_registration: Arc<AtomicBool>,
    panic_registration_before: Arc<AtomicBool>,
    panic_registration_after: Arc<AtomicBool>,
    panic_apply_before: Arc<AtomicBool>,
    panic_apply_after: Arc<AtomicBool>,
    apply_gate: Option<Arc<Gate>>,
    shutdowns: Arc<AtomicUsize>,
    panic_shutdown: Arc<AtomicBool>,
    events: Arc<Mutex<Vec<String>>>,
    geometry: Arc<Mutex<Option<[i32; 4]>>>,
}

impl DetachedHost for FakeHost {
    type Cancellation = FakeCancellation;

    fn cancellation_handle(&self) -> Self::Cancellation {
        self.cancellation.clone()
    }

    fn take_program_diagnostics(&self) -> Result<Vec<u8>, String> {
        Ok(b"[]".to_vec())
    }

    fn register_font(
        &self,
        family_id: u32,
        face_id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<(), String> {
        assert!(
            !self.panic_registration_before.swap(false, Ordering::SeqCst),
            "injected registration panic before mutation"
        );
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.registrations.fetch_add(1, Ordering::SeqCst);
        lock(&self.font_registrations).push((family_id, face_id, bytes, weight, style, flags));
        assert!(
            !self.panic_registration_after.swap(false, Ordering::SeqCst),
            "injected registration panic after mutation"
        );
        if let Some(gate) = &self.registration_gate {
            gate.wait();
        }
        if self.fail_registration.load(Ordering::SeqCst) {
            Err(HOST_DEAD.to_owned())
        } else {
            Ok(())
        }
    }

    fn register_asset_rgba(
        &self,
        _id: u32,
        _rgba: Vec<u8>,
        _width: u32,
        _height: u32,
    ) -> Result<(), String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.registrations.fetch_add(1, Ordering::SeqCst);
        if self.fail_registration.load(Ordering::SeqCst) {
            Err(HOST_DEAD.to_owned())
        } else {
            Ok(())
        }
    }

    fn register_program(&self, bytes: Vec<u8>) -> Result<ProgramRegistration, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.registrations.fetch_add(1, Ordering::SeqCst);
        lock(&self.program_registrations).push(bytes);
        if self.fail_registration.load(Ordering::SeqCst) {
            return Err(HOST_DEAD.to_owned());
        }
        Ok(match lock(&self.refuse_programs).clone() {
            Some(reason) => ProgramRegistration::Refused { reason },
            None => ProgramRegistration::Registered,
        })
    }

    fn resize_surface(&self, _width: i32, _height: i32) -> Result<i32, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(0)
    }

    fn set_viewport(
        &self,
        _x: f32,
        _y: f32,
        _scale: f32,
        _width: f32,
        _height: f32,
        _dpr: f32,
    ) -> Result<(), String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    fn set_background(&self, _bg: u32, _dot: u32, _pattern: u32) -> Result<(), String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    fn apply_deltas(&self, _bytes: Vec<u8>) -> Result<i32, String> {
        assert!(
            !self.panic_apply_before.swap(false, Ordering::SeqCst),
            "injected apply panic before mutation"
        );
        self.calls.fetch_add(1, Ordering::SeqCst);
        assert!(
            !self.panic_apply_after.swap(false, Ordering::SeqCst),
            "injected apply panic after mutation"
        );
        if let Some(gate) = &self.apply_gate {
            gate.wait();
        }
        Ok(0)
    }

    fn geometry(
        &self,
        _id: u32,
        _scale: f32,
        _contents_only: bool,
    ) -> Result<Option<[i32; 4]>, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(Some(lock(&self.geometry).unwrap_or([1, 2, 3, 4])))
    }

    fn wait_until_full(
        &self,
        _max_frames: u32,
        _max_wall_time_ms: f64,
    ) -> Result<RenderSettleEvidence, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(RenderSettleEvidence {
            status: RenderSettleStatus::Full,
            frames: 1,
            elapsed_ms: 0.5,
        })
    }

    fn export_node(
        &self,
        _id: u32,
        _scale: f32,
        _format: u32,
        _quality: u32,
        _contents_only: bool,
    ) -> Result<render_core::render::engine::RasterExportArtifact, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(render_core::render::engine::RasterExportArtifact {
            bytes: vec![137, 80, 78, 71],
            node_geometry: Some([0, 0, 1, 1]),
            effects_omitted: Vec::new(),
            images_omitted: Vec::new(),
        })
    }

    fn export_selection(
        &self,
        _node_ids: Vec<u32>,
        _scale: f32,
        _format: u32,
        _quality: u32,
        _contents_only: bool,
        _preview_window: Option<[i32; 4]>,
    ) -> Result<render_core::render::engine::RasterExportArtifact, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(render_core::render::engine::RasterExportArtifact {
            bytes: vec![137, 80, 78, 71],
            node_geometry: Some([0, 0, 1, 1]),
            effects_omitted: Vec::new(),
            images_omitted: Vec::new(),
        })
    }

    fn export_node_pdf(
        &self,
        _id: u32,
        _contents_only: bool,
    ) -> Result<render_core::native_api::PdfExportOutcome, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(render_core::native_api::PdfExportOutcome::Completed(
            render_core::native_api::PdfExport {
                bytes: b"%PDF-".to_vec(),
                report_json: "{}".to_owned(),
            },
        ))
    }

    fn shutdown(&mut self) {
        lock(&self.events).push(format!("shutdown:{}", self.id));
        self.shutdowns.fetch_add(1, Ordering::SeqCst);
        assert!(
            !self.panic_shutdown.swap(false, Ordering::SeqCst),
            "injected shutdown panic"
        );
    }
}

#[derive(Default)]
struct FakeFacts {
    next_host: AtomicUsize,
    calls: Arc<AtomicUsize>,
    registrations: Arc<AtomicUsize>,
    font_registrations: Arc<Mutex<Vec<FontRegistration>>>,
    program_registrations: Arc<Mutex<Vec<Vec<u8>>>>,
    refuse_programs: Arc<Mutex<Option<String>>>,
    shutdowns: Arc<AtomicUsize>,
    barriers: Arc<AtomicUsize>,
    events: Arc<Mutex<Vec<String>>>,
    registration_gate: Mutex<Option<Arc<Gate>>>,
    barrier_gate: Mutex<Option<Arc<Gate>>>,
    fail_registration: Arc<AtomicBool>,
    panic_registration_before: Arc<AtomicBool>,
    panic_registration_after: Arc<AtomicBool>,
    panic_apply_before: Arc<AtomicBool>,
    panic_apply_after: Arc<AtomicBool>,
    apply_gate: Mutex<Option<Arc<Gate>>>,
    panic_cancel: Arc<AtomicBool>,
    panic_barrier: Arc<AtomicBool>,
    panic_shutdown: Arc<AtomicBool>,
    geometry: Arc<Mutex<Option<[i32; 4]>>>,
}

impl FakeFacts {
    fn host(&self) -> FakeHost {
        let id = self.next_host.fetch_add(1, Ordering::SeqCst) + 1;
        FakeHost {
            id,
            cancellation: FakeCancellation {
                id,
                cancelled: Arc::new(AtomicBool::new(false)),
                barriers: Arc::clone(&self.barriers),
                events: Arc::clone(&self.events),
                barrier_gate: lock(&self.barrier_gate).clone(),
                panic_cancel: Arc::clone(&self.panic_cancel),
                panic_barrier: Arc::clone(&self.panic_barrier),
            },
            calls: Arc::clone(&self.calls),
            registrations: Arc::clone(&self.registrations),
            font_registrations: Arc::clone(&self.font_registrations),
            program_registrations: Arc::clone(&self.program_registrations),
            refuse_programs: Arc::clone(&self.refuse_programs),
            registration_gate: lock(&self.registration_gate).clone(),
            fail_registration: Arc::clone(&self.fail_registration),
            panic_registration_before: Arc::clone(&self.panic_registration_before),
            panic_registration_after: Arc::clone(&self.panic_registration_after),
            panic_apply_before: Arc::clone(&self.panic_apply_before),
            panic_apply_after: Arc::clone(&self.panic_apply_after),
            apply_gate: lock(&self.apply_gate).clone(),
            shutdowns: Arc::clone(&self.shutdowns),
            panic_shutdown: Arc::clone(&self.panic_shutdown),
            events: Arc::clone(&self.events),
            geometry: Arc::clone(&self.geometry),
        }
    }
}

fn registry(facts: Arc<FakeFacts>) -> Arc<DetachedRenderSessionRegistry<FakeHost>> {
    Arc::new(DetachedRenderSessionRegistry::new(move || Ok(facts.host())))
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct VisibleHostSentinel {
    identity: usize,
    queued_calls: Vec<&'static str>,
    viewport: [i32; 4],
    layer: usize,
    shutdown_count: usize,
}

struct AppBoundarySentinel {
    visible: Mutex<VisibleHostSentinel>,
    detached: Arc<DetachedRenderSessionRegistry<FakeHost>>,
}

impl crate::DetachedRegistryState<FakeHost> for AppBoundarySentinel {
    fn detached_sessions(&self) -> &Arc<DetachedRenderSessionRegistry<FakeHost>> {
        &self.detached
    }
}

#[test]
fn app_boundary_detached_work_preserves_visible_sentinel_and_auxiliary_admission() {
    let facts = Arc::new(FakeFacts::default());
    let state = AppBoundarySentinel {
        visible: Mutex::new(VisibleHostSentinel {
            identity: 0x5eed,
            queued_calls: vec!["visible-pending"],
            viewport: [3, 5, 640, 480],
            layer: 0x1a7e,
            shutdown_count: 0,
        }),
        detached: registry(facts),
    };
    let visible_before = lock(&state.visible).clone();
    let detached = crate::detached_sessions_for_boundary(&state);
    let first = detached.create_session().unwrap();
    detached.seal_resources(first).unwrap();
    detached.resize_surface(first, 20, 10).unwrap();
    detached
        .set_viewport(first, 0.0, 0.0, 1.0, 20.0, 10.0, 1.0)
        .unwrap();
    detached.set_background(first, 0, 0, 1).unwrap();
    detached
        .apply_deltas(first, render_core::testing::tiny_scene_delta_v2().0)
        .unwrap();

    crate::handle_detached_window_event(&state, "preferences", &tauri::WindowEvent::Destroyed);
    assert!(detached.session(first).is_ok());
    let second = detached.create_session().unwrap();
    assert_ne!(first, second);
    assert_eq!(*lock(&state.visible), visible_before);

    crate::handle_detached_window_event(&state, "main", &tauri::WindowEvent::Destroyed);
    assert_eq!(detached.create_session().unwrap_err(), SHUTDOWN);
    assert_eq!(*lock(&state.visible), visible_before);
}

#[test]
fn ids_cap_lookup_spawn_failure_unknown_and_destroy_are_exact() {
    let facts = Arc::new(FakeFacts::default());
    let attempts = Arc::new(AtomicUsize::new(0));
    let registry = Arc::new(DetachedRenderSessionRegistry::new({
        let facts = Arc::clone(&facts);
        let attempts = Arc::clone(&attempts);
        move || {
            if attempts.fetch_add(1, Ordering::SeqCst) == 0 {
                Err("spawn-failed".to_owned())
            } else {
                Ok(facts.host())
            }
        }
    }));
    assert_eq!(registry.create_session().unwrap_err(), "spawn-failed");
    let ids = (0..4)
        .map(|_| registry.create_session().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(ids, vec![2, 3, 4, 5]);
    assert_eq!(registry.create_session().unwrap_err(), SESSION_CAP);
    assert_eq!(registry.session(99).err().unwrap(), UNKNOWN_SESSION);
    assert!(registry.destroy_session(3).unwrap());
    assert!(!registry.destroy_session(3).unwrap());
    assert_eq!(registry.create_session().unwrap(), 6);
}

#[test]
fn four_concurrent_create_reservations_consume_the_cap_before_any_builder_returns() {
    let facts = Arc::new(FakeFacts::default());
    let build = Arc::new(Gate::default());
    let builder_attempts = Arc::new(AtomicUsize::new(0));
    let registry = Arc::new(DetachedRenderSessionRegistry::new({
        let facts = Arc::clone(&facts);
        let build = Arc::clone(&build);
        let builder_attempts = Arc::clone(&builder_attempts);
        move || {
            if builder_attempts.fetch_add(1, Ordering::SeqCst) < 4 {
                build.wait();
            }
            Ok(facts.host())
        }
    }));
    let creates = (0..4)
        .map(|_| {
            let registry = Arc::clone(&registry);
            thread::spawn(move || registry.create_session())
        })
        .collect::<Vec<_>>();

    build.await_entered(4);
    assert_eq!(
        registry.test_accounting(),
        (0, 4, 0, 5, false, false, 0),
        "all four builders own reservations before returning",
    );
    let fifth = registry.create_session();
    let attempts_after_fifth = builder_attempts.load(Ordering::SeqCst);

    build.release();
    let mut ids = creates
        .into_iter()
        .map(|create| create.join().unwrap().unwrap())
        .collect::<Vec<_>>();
    ids.sort_unstable();
    assert_eq!(fifth, Err(SESSION_CAP.to_owned()));
    assert_eq!(attempts_after_fifth, 4);
    assert_eq!(ids, vec![1, 2, 3, 4]);
    assert_eq!(registry.test_accounting(), (4, 0, 0, 5, false, false, 0));
}

#[test]
fn checked_id_exhaustion_never_wraps_reuses_or_starts_a_builder() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    registry.test_set_next_id(u64::MAX);
    assert_eq!(registry.create_session(), Ok(u64::MAX));
    assert_eq!(facts.next_host.load(Ordering::SeqCst), 1);
    assert_eq!(registry.create_session(), Err(SESSION_CAP.to_owned()));
    assert_eq!(facts.next_host.load(Ordering::SeqCst), 1);
    assert!(registry.destroy_session(u64::MAX).unwrap());
    assert_eq!(registry.create_session(), Err(SESSION_CAP.to_owned()));
    assert_eq!(facts.next_host.load(Ordering::SeqCst), 1);
    assert_eq!(registry.test_accounting(), (0, 0, 0, 0, false, false, 0));
}

#[test]
fn prepared_apply_close_race_refuses_late_commit_with_outer_locks_free() {
    let facts = Arc::new(FakeFacts::default());
    let apply_gate = Arc::new(Gate::default());
    *lock(&facts.apply_gate) = Some(Arc::clone(&apply_gate));
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    ready_for_apply(&registry, id);
    let session = registry.session(id).unwrap();

    let applying = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || {
            registry.apply_deltas(id, render_core::testing::tiny_scene_delta_v2().0)
        })
    };
    apply_gate.await_entered(1);
    assert!(registry.test_registry_lock_available());
    assert!(session.state.try_lock().is_ok());

    let destroying = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.destroy_session(id))
    };
    let deadline = Instant::now() + Duration::from_secs(2);
    while !lock(&facts.events).iter().any(|event| event == "cancel:1") {
        assert!(
            Instant::now() < deadline,
            "destroy did not close-mark apply"
        );
        thread::yield_now();
    }
    let phase_before_release = lock(&session.state).phase;
    apply_gate.release();
    assert_eq!(phase_before_release, SessionPhase::Closing);
    assert_eq!(applying.join().unwrap(), Err(CANCELLED.to_owned()));
    assert_eq!(destroying.join().unwrap(), Ok(true));
    assert_eq!(registry.test_accounting(), (0, 0, 0, 2, false, false, 0));
}

#[test]
fn poisoned_registry_session_and_host_locks_recover_without_stranding_accounting() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();

    assert!(catch_unwind(AssertUnwindSafe(|| registry.test_poison_registry_lock())).is_err());
    assert!(catch_unwind(AssertUnwindSafe(|| registry.test_poison_session_lock(id))).is_err());
    assert!(catch_unwind(AssertUnwindSafe(|| registry.test_poison_host_lock(id))).is_err());

    registry
        .register_font(id, 1, vec![1], 400, 0, 0)
        .expect("all production lock helpers recover poison");
    assert!(registry.destroy_session(id).unwrap());
    registry.shutdown_all();
    assert_eq!(registry.test_accounting(), (0, 0, 0, 2, true, false, 0));
}

#[test]
fn coordinator_unwind_at_each_phase_runs_fallback_and_balances_every_permit() {
    for phase in [
        ShutdownCoordinatorPhase::BeforeBarriers,
        ShutdownCoordinatorPhase::BetweenBarriers,
        ShutdownCoordinatorPhase::DuringJoin,
    ] {
        let facts = Arc::new(FakeFacts::default());
        let registry = registry(Arc::clone(&facts));
        for _ in 0..4 {
            registry.create_session().unwrap();
        }
        assert!(catch_unwind(AssertUnwindSafe(|| {
            registry.test_shutdown_with_injected_unwind(phase)
        }))
        .is_err());
        registry.shutdown_all();
        assert_eq!(
            registry.test_accounting(),
            (0, 0, 0, 5, true, false, 0),
            "fallback must drain every phase for {phase:?}",
        );
        assert_eq!(facts.barriers.load(Ordering::SeqCst), 4);
        assert_eq!(facts.shutdowns.load(Ordering::SeqCst), 4);
        let events = lock(&facts.events);
        let first_barrier = events
            .iter()
            .position(|event| event.starts_with("barrier:"))
            .unwrap();
        let first_shutdown = events
            .iter()
            .position(|event| event.starts_with("shutdown:"))
            .unwrap();
        assert_eq!(
            events[..first_barrier]
                .iter()
                .filter(|event| event.starts_with("cancel:"))
                .count(),
            4,
        );
        assert_eq!(
            events[..first_shutdown]
                .iter()
                .filter(|event| event.starts_with("barrier:"))
                .count(),
            4,
        );
        drop(events);
        assert_eq!(registry.create_session(), Err(SHUTDOWN.to_owned()));
    }
}

#[test]
fn destroying_holds_capacity_until_cancel_barrier_and_join_finish() {
    let facts = Arc::new(FakeFacts::default());
    let barrier = Arc::new(Gate::default());
    *lock(&facts.barrier_gate) = Some(Arc::clone(&barrier));
    let registry = registry(Arc::clone(&facts));
    let ids = (0..4)
        .map(|_| registry.create_session().unwrap())
        .collect::<Vec<_>>();
    let destroy = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.destroy_session(ids[0]).unwrap())
    };
    barrier.await_entered(1);
    assert_eq!(registry.create_session().unwrap_err(), SESSION_CAP);
    barrier.release();
    assert!(destroy.join().unwrap());
    assert_eq!(registry.create_session().unwrap(), 5);
}

#[test]
fn shutdown_racing_a_reserved_create_cleans_the_late_host_before_return() {
    let facts = Arc::new(FakeFacts::default());
    let build = Arc::new(Gate::default());
    let registry = Arc::new(DetachedRenderSessionRegistry::new({
        let facts = Arc::clone(&facts);
        let build = Arc::clone(&build);
        move || {
            build.wait();
            Ok(facts.host())
        }
    }));
    let create = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.create_session())
    };
    build.await_entered(1);
    let shutdown = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.shutdown_all())
    };
    let deadline = Instant::now() + Duration::from_secs(2);
    while !registry.is_closing() {
        assert!(
            Instant::now() < deadline,
            "shutdown did not linearize closing"
        );
        thread::yield_now();
    }
    build.release();
    assert_eq!(create.join().unwrap().unwrap_err(), SHUTDOWN);
    shutdown.join().unwrap();
    assert_eq!(facts.shutdowns.load(Ordering::SeqCst), 1);
    assert_eq!(facts.barriers.load(Ordering::SeqCst), 1);
    assert_eq!(registry.create_session().unwrap_err(), SHUTDOWN);
}

#[test]
fn shutdown_flags_every_host_before_any_barrier_and_joins_after_all_barriers() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    for _ in 0..4 {
        registry.create_session().unwrap();
    }
    registry.shutdown_all();
    registry.shutdown_all();
    let events = lock(&facts.events).clone();
    let first_barrier = events
        .iter()
        .position(|event| event.starts_with("barrier:"))
        .unwrap();
    let first_shutdown = events
        .iter()
        .position(|event| event.starts_with("shutdown:"))
        .unwrap();
    assert_eq!(
        events[..first_barrier]
            .iter()
            .filter(|event| event.starts_with("cancel:"))
            .count(),
        4
    );
    assert_eq!(
        events[..first_shutdown]
            .iter()
            .filter(|event| event.starts_with("barrier:"))
            .count(),
        4
    );
    assert_eq!(facts.shutdowns.load(Ordering::SeqCst), 4);
}

#[test]
fn provisional_registration_linearizes_against_seal_and_duplicate_ids() {
    let facts = Arc::new(FakeFacts::default());
    let registration = Arc::new(Gate::default());
    *lock(&facts.registration_gate) = Some(Arc::clone(&registration));
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    let registering = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.register_font(id, 7, vec![1], 400, 0, 0))
    };
    registration.await_entered(1);
    assert_eq!(registry.seal_resources(id).unwrap_err(), RESOURCE_BUSY);
    assert_eq!(
        registry
            .register_font(id, 7, vec![2], 400, 0, 0)
            .unwrap_err(),
        LIMIT
    );
    registration.release();
    registering.join().unwrap().unwrap();
    registry.seal_resources(id).unwrap();
    assert_eq!(
        registry
            .register_font(id, 8, vec![1], 400, 0, 0)
            .unwrap_err(),
        INVALID_PAYLOAD
    );
}

#[test]
fn host_registration_failure_rolls_back_and_terminalizes() {
    let facts = Arc::new(FakeFacts::default());
    facts.fail_registration.store(true, Ordering::SeqCst);
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    assert_eq!(
        registry
            .register_font(id, 1, vec![1], 400, 0, 0)
            .unwrap_err(),
        HOST_DEAD
    );
    assert_eq!(
        lock(&registry.session(id).unwrap().state).phase,
        SessionPhase::Closing
    );
    assert_eq!(registry.seal_resources(id).unwrap_err(), INVALID_PAYLOAD);
}

#[test]
fn local_pre_host_failure_rolls_back_exactly_and_allows_retry() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    assert_eq!(
        registry
            .register_font_with_prepare_failure(id, 9, vec![1, 2, 3])
            .unwrap_err(),
        "detached-renderer: local-allocation"
    );
    assert_eq!(facts.calls.load(Ordering::SeqCst), 0);
    {
        let session = registry.session(id).unwrap();
        let state = lock(&session.state);
        assert_eq!(state.phase, SessionPhase::Created);
        assert_eq!((state.entry_count, state.font_bytes), (0, 0));
    }
    registry.register_font(id, 9, vec![1], 400, 0, 0).unwrap();
}

#[test]
fn unrelated_sessions_run_in_parallel_while_one_session_serializes_host_calls() {
    let facts = Arc::new(FakeFacts::default());
    let registration = Arc::new(Gate::default());
    *lock(&facts.registration_gate) = Some(Arc::clone(&registration));
    let registry = registry(Arc::clone(&facts));
    let first = registry.create_session().unwrap();
    let second = registry.create_session().unwrap();

    let first_call = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.register_font(first, 1, vec![1], 400, 0, 0))
    };
    let same_session = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.register_font(first, 2, vec![1], 400, 0, 0))
    };
    let other_session = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.register_font(second, 1, vec![1], 400, 0, 0))
    };

    registration.await_entered(2);
    assert_eq!(registration.entered.load(Ordering::SeqCst), 2);
    registration.release();
    first_call.join().unwrap().unwrap();
    same_session.join().unwrap().unwrap();
    other_session.join().unwrap().unwrap();
    assert_eq!(facts.registrations.load(Ordering::SeqCst), 3);
}

#[test]
fn phase_machine_requires_order_full_and_exact_export_parameters() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    let delta = render_core::testing::tiny_scene_delta_v2().0;
    assert_eq!(
        registry.apply_deltas(id, delta.clone()).unwrap_err(),
        INVALID_PAYLOAD
    );
    registry.seal_resources(id).unwrap();
    assert_eq!(registry.seal_resources(id).unwrap_err(), INVALID_PAYLOAD);
    registry.resize_surface(id, 20, 10).unwrap();
    registry
        .set_viewport(id, 0.0, 0.0, 2.0, 10.0, 5.0, 1.0)
        .unwrap();
    registry.set_background(id, 0, 0, 1).unwrap();
    registry.apply_deltas(id, delta).unwrap();
    assert_eq!(
        registry
            .apply_deltas(id, render_core::testing::tiny_scene_delta_v2().0)
            .unwrap_err(),
        INVALID_PAYLOAD
    );
    assert_eq!(
        registry.geometry(id, 1, 2.0, true).unwrap(),
        Some([1, 2, 3, 4])
    );
    assert_eq!(
        registry
            .export_selection(id, vec![1, 2], 2.0, 0, 100, true)
            .unwrap_err(),
        INVALID_PAYLOAD
    );
    let evidence = registry.wait_until_full(id, 2, 10.0).unwrap();
    assert_eq!(evidence.status, RenderSettleStatus::Full);
    assert_eq!(
        registry.wait_until_full(id, 2, 10.0).unwrap_err(),
        INVALID_PAYLOAD
    );
    // PNG (0) and JPG (1) are the raster formats; any other code is refused.
    assert_eq!(
        registry.export_node(id, 1, 2.0, 2, 100, true).unwrap_err(),
        INVALID_PAYLOAD
    );
    for format in [0, 1] {
        assert_eq!(
            registry
                .export_node(id, 1, 2.0, format, 100, true)
                .unwrap()
                .artifact
                .bytes,
            vec![137, 80, 78, 71]
        );
    }
    // A PDF ignores the scale but keeps the applied viewport's contents-only framing.
    assert_eq!(
        registry.export_node_pdf(id, 1, false).unwrap_err(),
        INVALID_PAYLOAD
    );
    match registry.export_node_pdf(id, 1, true).unwrap() {
        render_core::native_api::PdfExportOutcome::Completed(export) => {
            assert_eq!(export.bytes, b"%PDF-".to_vec())
        }
        render_core::native_api::PdfExportOutcome::Failed(_) => panic!("PDF export failed"),
    }
    for node_ids in [vec![], vec![1, 1], (0..33).collect()] {
        assert_eq!(
            registry
                .export_selection(id, node_ids, 2.0, 0, 100, true)
                .unwrap_err(),
            INVALID_PAYLOAD
        );
    }
    assert_eq!(
        registry
            .export_selection(id, vec![1, 2], 1.0, 0, 100, true)
            .unwrap_err(),
        INVALID_PAYLOAD
    );
    assert_eq!(
        registry
            .export_selection(id, vec![1, 2], 2.0, 0, 100, true)
            .unwrap()
            .artifact
            .bytes,
        vec![137, 80, 78, 71]
    );
    assert_eq!(
        registry.resize_surface(id, 1, 1).unwrap_err(),
        INVALID_PAYLOAD
    );
}

#[test]
fn returned_geometry_is_validated_against_safe_backend_bounds_and_terminalizes() {
    for invalid in [
        [0, 0, 0, 1],
        [0, 0, -1, 1],
        [i32::MAX, 0, 1, 1],
        [0, 0, 8_193, 1],
        [0, 0, 8_001, 8_000],
    ] {
        let facts = Arc::new(FakeFacts::default());
        *lock(&facts.geometry) = Some(invalid);
        let registry = registry(Arc::clone(&facts));
        let id = registry.create_session().unwrap();
        registry.seal_resources(id).unwrap();
        registry.resize_surface(id, 20, 10).unwrap();
        registry
            .set_viewport(id, 0.0, 0.0, 1.0, 20.0, 10.0, 1.0)
            .unwrap();
        registry.set_background(id, 0, 0, 1).unwrap();
        registry
            .apply_deltas(id, render_core::testing::tiny_scene_delta_v2().0)
            .unwrap();

        assert_eq!(
            registry.geometry(id, 1, 1.0, true).unwrap_err(),
            INVALID_PAYLOAD,
            "invalid geometry {invalid:?} must be refused",
        );
        assert_eq!(
            lock(&registry.session(id).unwrap().state).phase,
            SessionPhase::Closing,
        );
    }

    let facts = Arc::new(FakeFacts::default());
    *lock(&facts.geometry) = Some([-1, -3, 21, 9]);
    let signed_registry = registry(facts);
    let id = signed_registry.create_session().unwrap();
    signed_registry.seal_resources(id).unwrap();
    signed_registry.resize_surface(id, 20, 10).unwrap();
    signed_registry
        .set_viewport(id, 0.0, 0.0, 1.0, 20.0, 10.0, 1.0)
        .unwrap();
    signed_registry.set_background(id, 0, 0, 1).unwrap();
    signed_registry
        .apply_deltas(id, render_core::testing::tiny_scene_delta_v2().0)
        .unwrap();
    assert_eq!(
        signed_registry.geometry(id, 1, 1.0, true).unwrap(),
        Some([-1, -3, 21, 9]),
    );

    let facts = Arc::new(FakeFacts::default());
    *lock(&facts.geometry) = Some([9_000, -9_000, 8_192, 1]);
    let out_of_surface_registry = registry(facts);
    let id = out_of_surface_registry.create_session().unwrap();
    ready_for_apply(&out_of_surface_registry, id);
    out_of_surface_registry
        .apply_deltas(id, render_core::testing::tiny_scene_delta_v2().0)
        .unwrap();
    assert_eq!(
        out_of_surface_registry.geometry(id, 1, 1.0, true).unwrap(),
        Some([9_000, -9_000, 8_192, 1]),
        "signed and out-of-surface origins do not increase export allocation",
    );
}

#[test]
fn exact_resource_limits_and_rejected_inputs_do_no_host_work() {
    let fixture = wire_fixture();
    let limits = &fixture["limits"];
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    let session = registry.session(id).unwrap();
    {
        let mut state = lock(&session.state);
        state.entry_count = limits["combinedResourceEntries"]["accepted"]
            .as_u64()
            .unwrap() as usize;
        state.font_bytes = limits["aggregateFontBytes"]["accepted"].as_u64().unwrap() as usize;
        state.decoded_pixels = limits["aggregateRgbaPixels"]["accepted"].as_u64().unwrap();
    }
    let before = facts.calls.load(Ordering::SeqCst);
    assert_eq!(
        registry
            .register_font(id, 1, vec![1], 400, 0, 0)
            .unwrap_err(),
        LIMIT
    );
    assert_eq!(
        registry
            .register_asset_rgba(id, 1, vec![0; 4], 1, 1)
            .unwrap_err(),
        LIMIT
    );
    assert_eq!(
        registry
            .register_font(id, 2, vec![], 400, 0, 0)
            .unwrap_err(),
        INVALID_PAYLOAD
    );
    assert_eq!(
        registry
            .register_asset_rgba(id, 2, vec![0; 3], 1, 1)
            .unwrap_err(),
        INVALID_PAYLOAD
    );
    assert_eq!(facts.calls.load(Ordering::SeqCst), before);
}

#[test]
fn borrowed_admission_refuses_before_owned_copy_and_host_work() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    let copies = AtomicUsize::new(0);
    let copy_font = |bytes: &[u8]| {
        copies.fetch_add(1, Ordering::SeqCst);
        Ok(bytes.to_vec())
    };

    assert_eq!(
        registry
            .register_font_borrowed_with_prepare(u64::MAX, 1, &[1], 400, 0, 0, copy_font)
            .unwrap_err(),
        UNKNOWN_SESSION
    );
    {
        let session = registry.session(id).unwrap();
        lock(&session.state).font_bytes = 64 * 1024 * 1024;
    }
    assert_eq!(
        registry
            .register_font_borrowed_with_prepare(id, 1, &[1], 400, 0, 0, copy_font)
            .unwrap_err(),
        LIMIT
    );
    assert_eq!(copies.load(Ordering::SeqCst), 0);
    assert_eq!(facts.calls.load(Ordering::SeqCst), 0);
    {
        let session = registry.session(id).unwrap();
        lock(&session.state).font_bytes = 0;
    }
    registry
        .register_font_borrowed_with_prepare(id, 1, &[1], 400, 0, 0, copy_font)
        .unwrap();
    assert_eq!(copies.load(Ordering::SeqCst), 1);
    assert_eq!(facts.calls.load(Ordering::SeqCst), 1);
    assert_eq!(
        registry
            .register_font_borrowed_with_prepare(id, 1, &[2], 400, 0, 0, copy_font)
            .unwrap_err(),
        LIMIT
    );
    assert_eq!(copies.load(Ordering::SeqCst), 1);
    assert_eq!(facts.calls.load(Ordering::SeqCst), 1);

    let image_id = registry.create_session().unwrap();
    {
        let session = registry.session(image_id).unwrap();
        lock(&session.state).decoded_pixels = 64_000_000;
    }
    assert_eq!(
        registry
            .register_asset_rgba_borrowed_with_prepare(image_id, 1, &[0; 4], 1, 1, |bytes| {
                copies.fetch_add(1, Ordering::SeqCst);
                Ok(bytes.to_vec())
            })
            .unwrap_err(),
        LIMIT
    );
    assert_eq!(copies.load(Ordering::SeqCst), 1);
    assert_eq!(facts.calls.load(Ordering::SeqCst), 1);
    {
        let session = registry.session(image_id).unwrap();
        lock(&session.state).decoded_pixels = 0;
    }
    registry
        .register_asset_rgba_borrowed_with_prepare(image_id, 1, &[0; 4], 1, 1, |bytes| {
            copies.fetch_add(1, Ordering::SeqCst);
            Ok(bytes.to_vec())
        })
        .unwrap();
    assert_eq!(copies.load(Ordering::SeqCst), 2);
    assert_eq!(facts.calls.load(Ordering::SeqCst), 2);
    assert_eq!(
        registry
            .register_asset_rgba_borrowed_with_prepare(image_id, 1, &[0; 4], 1, 1, |bytes| {
                copies.fetch_add(1, Ordering::SeqCst);
                Ok(bytes.to_vec())
            })
            .unwrap_err(),
        LIMIT
    );
    assert_eq!(copies.load(Ordering::SeqCst), 2);
    assert_eq!(facts.calls.load(Ordering::SeqCst), 2);

    let apply_id = registry.create_session().unwrap();
    registry.seal_resources(apply_id).unwrap();
    registry.resize_surface(apply_id, 20, 10).unwrap();
    registry
        .set_viewport(apply_id, 0.0, 0.0, 1.0, 20.0, 10.0, 1.0)
        .unwrap();
    registry.set_background(apply_id, 0, 0, 1).unwrap();
    let calls_before_apply = facts.calls.load(Ordering::SeqCst);
    assert_eq!(
        registry
            .apply_deltas_borrowed_with_prepare(apply_id, b"not-a-bulk", |bytes| {
                copies.fetch_add(1, Ordering::SeqCst);
                Ok(bytes.to_vec())
            })
            .unwrap_err(),
        INVALID_PAYLOAD
    );
    assert_eq!(copies.load(Ordering::SeqCst), 2);
    assert_eq!(facts.calls.load(Ordering::SeqCst), calls_before_apply);
    let delta = render_core::testing::tiny_scene_delta_v2().0;
    assert_eq!(
        registry
            .apply_deltas_borrowed_with_prepare(apply_id, &delta, |bytes| {
                copies.fetch_add(1, Ordering::SeqCst);
                Ok(bytes.to_vec())
            })
            .unwrap(),
        0
    );
    assert_eq!(copies.load(Ordering::SeqCst), 3);
    assert_eq!(facts.calls.load(Ordering::SeqCst), calls_before_apply + 1);
}

#[test]
fn count_font_byte_and_pixel_caps_each_accept_exact_and_reject_plus_one() {
    let fixture = wire_fixture();
    let limits = &fixture["limits"];
    let max_entries = limits["combinedResourceEntries"]["accepted"]
        .as_u64()
        .unwrap() as usize;
    let max_font_bytes = limits["aggregateFontBytes"]["accepted"].as_u64().unwrap() as usize;
    let max_pixels = limits["aggregateRgbaPixels"]["accepted"].as_u64().unwrap();
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));

    let count_id = registry.create_session().unwrap();
    {
        let session = registry.session(count_id).unwrap();
        lock(&session.state).entry_count = max_entries - 1;
    }
    registry
        .register_font(count_id, 1, vec![1], 400, 0, 0)
        .unwrap();
    assert_eq!(
        registry
            .register_font(count_id, 2, vec![1], 400, 0, 0)
            .unwrap_err(),
        LIMIT
    );

    let font_id = registry.create_session().unwrap();
    {
        let session = registry.session(font_id).unwrap();
        lock(&session.state).font_bytes = max_font_bytes - 1;
    }
    registry
        .register_font(font_id, 1, vec![1], 400, 0, 0)
        .unwrap();
    assert_eq!(
        registry
            .register_font(font_id, 2, vec![1], 400, 0, 0)
            .unwrap_err(),
        LIMIT
    );

    let pixel_id = registry.create_session().unwrap();
    {
        let session = registry.session(pixel_id).unwrap();
        lock(&session.state).decoded_pixels = max_pixels - 1;
    }
    registry
        .register_asset_rgba(pixel_id, 1, vec![0; 4], 1, 1)
        .unwrap();
    assert_eq!(
        registry
            .register_asset_rgba(pixel_id, 2, vec![0; 4], 1, 1)
            .unwrap_err(),
        LIMIT
    );
}

fn ready_for_apply(registry: &DetachedRenderSessionRegistry<FakeHost>, id: u64) {
    registry.seal_resources(id).unwrap();
    registry.resize_surface(id, 20, 10).unwrap();
    registry
        .set_viewport(id, 0.0, 0.0, 1.0, 20.0, 10.0, 1.0)
        .unwrap();
    registry.set_background(id, 0, 0, 1).unwrap();
}

#[test]
fn font_registration_preserves_distinct_family_and_face_ids_bytes_and_flags() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    let session_id = registry.create_session().unwrap();
    let (prepared, bytes) = registry
        .prepare_font_registration(session_id, 71, 72, &[4, 5, 6], 450, 1, 2)
        .unwrap();

    registry.finish_font_registration(prepared, bytes).unwrap();

    assert_eq!(
        lock(&facts.font_registrations).as_slice(),
        &[(71, 72, vec![4, 5, 6], 450, 1, 2)]
    );
}

#[test]
fn prepared_guards_rollback_direct_drop_and_clone_unwind_before_host_work() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));

    let resource_id = registry.create_session().unwrap();
    let (prepared, bytes) = registry
        .prepare_font_registration(resource_id, 71, 72, &[1, 2, 3], 450, 1, 2)
        .unwrap();
    drop(bytes);
    drop(prepared);
    registry
        .register_font(resource_id, 71, vec![4], 450, 1, 2)
        .expect("dropping a pre-host guard rolls back exact admitted metadata");

    let clone_panic_id = registry.create_session().unwrap();
    let panic = catch_unwind(AssertUnwindSafe(|| {
        let _ = registry.register_font_borrowed_with_prepare(
            clone_panic_id,
            81,
            &[1, 2, 3],
            400,
            0,
            0,
            |_| panic!("injected clone panic"),
        );
    }));
    assert!(panic.is_err());
    registry
        .register_font(clone_panic_id, 81, vec![9], 400, 0, 0)
        .expect("clone unwind rolls back and permits the only safe retry");

    let apply_id = registry.create_session().unwrap();
    ready_for_apply(&registry, apply_id);
    let delta = render_core::testing::tiny_scene_delta_v2().0;
    let (prepared, bytes) = registry.prepare_apply_deltas(apply_id, &delta).unwrap();
    drop(bytes);
    drop(prepared);
    assert_eq!(registry.apply_deltas(apply_id, delta.clone()).unwrap(), 0);

    let apply_clone_panic_id = registry.create_session().unwrap();
    ready_for_apply(&registry, apply_clone_panic_id);
    let panic = catch_unwind(AssertUnwindSafe(|| {
        let _ = registry.apply_deltas_borrowed_with_prepare(apply_clone_panic_id, &delta, |_| {
            panic!("injected apply clone panic")
        });
    }));
    assert!(panic.is_err());
    assert_eq!(
        registry.apply_deltas(apply_clone_panic_id, delta).unwrap(),
        0,
    );
}

#[test]
fn prepared_guards_terminalize_host_panics_before_and_after_simulated_mutation() {
    for after_mutation in [false, true] {
        let facts = Arc::new(FakeFacts::default());
        if after_mutation {
            facts.panic_registration_after.store(true, Ordering::SeqCst);
        } else {
            facts
                .panic_registration_before
                .store(true, Ordering::SeqCst);
        }
        let registry = registry(Arc::clone(&facts));
        let id = registry.create_session().unwrap();
        let (prepared, bytes) = registry
            .prepare_font_registration(id, 91, 92, &[1, 2], 500, 1, 3)
            .unwrap();
        let panic = catch_unwind(AssertUnwindSafe(|| {
            registry.finish_font_registration(prepared, bytes)
        }));
        assert!(panic.is_err());
        let session = registry.session(id).unwrap();
        let state = lock(&session.state);
        assert_eq!(state.phase, SessionPhase::Closing);
        assert_eq!(state.entry_count, 0);
        assert_eq!(state.font_bytes, 0);
        drop(state);
        assert!(lock(&facts.events).iter().any(|event| event == "cancel:1"));
        assert_eq!(
            registry
                .register_font(id, 91, vec![3], 500, 1, 3)
                .unwrap_err(),
            INVALID_PAYLOAD,
        );
    }

    for after_mutation in [false, true] {
        let facts = Arc::new(FakeFacts::default());
        if after_mutation {
            facts.panic_apply_after.store(true, Ordering::SeqCst);
        } else {
            facts.panic_apply_before.store(true, Ordering::SeqCst);
        }
        let registry = registry(Arc::clone(&facts));
        let id = registry.create_session().unwrap();
        ready_for_apply(&registry, id);
        let delta = render_core::testing::tiny_scene_delta_v2().0;
        let (prepared, bytes) = registry.prepare_apply_deltas(id, &delta).unwrap();
        let panic = catch_unwind(AssertUnwindSafe(|| {
            registry.finish_apply_deltas(prepared, bytes)
        }));
        assert!(panic.is_err());
        assert_eq!(
            lock(&registry.session(id).unwrap().state).phase,
            SessionPhase::Closing,
        );
        assert!(lock(&facts.events).iter().any(|event| event == "cancel:1"));
        assert_eq!(
            registry.apply_deltas(id, delta).unwrap_err(),
            INVALID_PAYLOAD
        );
    }
}

#[test]
fn close_before_registration_reply_prevents_late_commit() {
    let facts = Arc::new(FakeFacts::default());
    let registration = Arc::new(Gate::default());
    *lock(&facts.registration_gate) = Some(Arc::clone(&registration));
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    let registering = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.register_font(id, 1, vec![1], 400, 0, 0))
    };
    registration.await_entered(1);
    let destroying = {
        let registry = Arc::clone(&registry);
        thread::spawn(move || registry.destroy_session(id).unwrap())
    };
    let deadline = Instant::now() + Duration::from_secs(2);
    while !lock(&facts.events).iter().any(|event| event == "cancel:1") {
        assert!(
            Instant::now() < deadline,
            "destroy did not close and cancel"
        );
        thread::yield_now();
    }
    registration.release();
    assert_eq!(registering.join().unwrap().unwrap_err(), CANCELLED);
    assert!(destroying.join().unwrap());
}

#[test]
fn four_concurrent_destroys_cancel_before_blocked_barriers_and_release_the_cap() {
    let facts = Arc::new(FakeFacts::default());
    let barrier = Arc::new(Gate::default());
    *lock(&facts.barrier_gate) = Some(Arc::clone(&barrier));
    let registry = registry(Arc::clone(&facts));
    let ids = (0..4)
        .map(|_| registry.create_session().unwrap())
        .collect::<Vec<_>>();
    let destroys = ids
        .into_iter()
        .map(|id| {
            let registry = Arc::clone(&registry);
            thread::spawn(move || registry.destroy_session(id).unwrap())
        })
        .collect::<Vec<_>>();
    barrier.await_entered(4);
    let events = lock(&facts.events).clone();
    assert_eq!(
        events
            .iter()
            .filter(|event| event.starts_with("cancel:"))
            .count(),
        4
    );
    assert_eq!(registry.create_session().unwrap_err(), SESSION_CAP);
    barrier.release();
    for destroy in destroys {
        assert!(destroy.join().unwrap());
    }
    for expected in 5..=8 {
        assert_eq!(registry.create_session().unwrap(), expected);
    }
}

#[test]
fn cleanup_panics_are_contained_and_permits_are_released() {
    let facts = Arc::new(FakeFacts::default());
    facts.panic_cancel.store(true, Ordering::SeqCst);
    facts.panic_barrier.store(true, Ordering::SeqCst);
    facts.panic_shutdown.store(true, Ordering::SeqCst);
    let registry = registry(Arc::clone(&facts));
    for _ in 0..4 {
        registry.create_session().unwrap();
    }
    registry.shutdown_all();
    registry.shutdown_all();
    assert_eq!(registry.create_session().unwrap_err(), SHUTDOWN);
    assert_eq!(facts.shutdowns.load(Ordering::SeqCst), 4);
}

#[test]
fn pure_validators_reject_boundaries_before_host_work() {
    let fixture = wire_fixture();
    let limits = &fixture["limits"];
    let frames = limits["maxFrames"]["accepted"].as_array().unwrap();
    let walls = limits["maxWallTimeMs"]["accepted"].as_array().unwrap();
    assert!(validate_settle_budget(
        frames[0].as_u64().unwrap() as u32,
        walls[0].as_f64().unwrap(),
    )
    .is_ok());
    assert!(validate_settle_budget(
        frames[1].as_u64().unwrap() as u32,
        walls[1].as_f64().unwrap(),
    )
    .is_ok());
    for invalid in limits["maxFrames"]["rejected"].as_array().unwrap() {
        assert_eq!(
            validate_settle_budget(invalid.as_u64().unwrap() as u32, 1.0),
            Err(INVALID_PAYLOAD)
        );
    }
    for invalid in limits["maxWallTimeMs"]["rejected"].as_array().unwrap() {
        assert_eq!(
            validate_settle_budget(1, invalid.as_f64().unwrap()),
            Err(INVALID_PAYLOAD)
        );
    }
    for invalid in [f64::NAN, f64::INFINITY] {
        assert_eq!(validate_settle_budget(1, invalid), Err(INVALID_PAYLOAD));
    }
    let dimensions = limits["surfaceDimension"]["accepted"].as_array().unwrap();
    assert!(validate_resize(dimensions[0].as_u64().unwrap() as u32, 1).is_ok());
    assert!(validate_resize(dimensions[1].as_u64().unwrap() as u32, 1).is_ok());
    for invalid in limits["surfaceDimension"]["rejected"].as_array().unwrap() {
        assert_eq!(
            validate_resize(invalid.as_u64().unwrap() as u32, 1),
            Err(INVALID_PAYLOAD)
        );
    }
    let max_pixels = limits["surfacePixels"]["accepted"].as_u64().unwrap();
    assert_eq!(max_pixels, 8_000 * 8_000);
    assert!(validate_resize(8_000, 8_000).is_ok());
    assert_eq!(validate_resize(8_001, 8_000), Err(INVALID_PAYLOAD));
    let valid = render_core::testing::tiny_scene_delta_v2().0;
    assert!(preflight_bulk_delta(&valid).is_ok());
    let mut wrong_magic = valid.clone();
    wrong_magic[0] ^= 0xff;
    assert_eq!(preflight_bulk_delta(&wrong_magic), Err(INVALID_PAYLOAD));
    let mut trailing = valid;
    trailing.push(0);
    assert_eq!(preflight_bulk_delta(&trailing), Err(INVALID_PAYLOAD));
    assert_eq!(BACKGROUND_UNREADY, "detached-renderer: background-unready");
}

#[test]
fn a_viewport_is_bounded_by_device_pixels_and_its_world_size_only_by_the_world_limit() {
    let fixture = wire_fixture();
    let world = &fixture["limits"]["viewportWorldDimension"];
    let sealed = || {
        let registry = registry(Arc::new(FakeFacts::default()));
        let id = registry.create_session().unwrap();
        registry.seal_resources(id).unwrap();
        (registry, id)
    };

    // A tall page: 10 000 world units drawn at 0.15. The surface is sized in
    // f32 by both halves: 800 x 0.15 is 120.00001 -> 121.
    for (width, height, device) in [
        (800.0, 10_000.0, (121, 1_500)),
        (10_000.0, 800.0, (1_500, 121)),
    ] {
        let (registry, id) = sealed();
        registry.resize_surface(id, device.0, device.1).unwrap();
        registry
            .set_viewport(id, 0.0, 0.0, 0.15, width, height, 1.0)
            .unwrap();
    }

    for value in world["accepted"].as_array().unwrap() {
        let value = value.as_f64().unwrap() as f32;
        let scale = 0.000_001_f32;
        let (registry, id) = sealed();
        registry
            .resize_surface(id, (value * scale).ceil() as u32, 1)
            .unwrap();
        registry
            .set_viewport(id, 0.0, 0.0, scale, value, 1.0 / scale, 1.0)
            .unwrap();
    }
    for value in world["rejected"].as_array().unwrap() {
        let (registry, id) = sealed();
        registry.resize_surface(id, 2, 1).unwrap();
        assert_eq!(
            registry.set_viewport(
                id,
                0.0,
                0.0,
                0.000_001,
                value.as_f64().unwrap() as f32,
                1.0,
                1.0,
            ),
            Err(INVALID_PAYLOAD.to_owned())
        );
    }

    // Device pixels: an axis past 8 192 at scale 1 is refused before any host call.
    let (registry, id) = sealed();
    registry.resize_surface(id, 8_000, 800).unwrap();
    assert_eq!(
        registry.set_viewport(id, 0.0, 0.0, 1.0, 10_000.0, 800.0, 1.0),
        Err(INVALID_PAYLOAD.to_owned())
    );
}

#[test]
fn shared_fixture_drives_production_viewport_and_export_limit_validators() {
    let fixture = wire_fixture();
    let scales = &fixture["limits"]["viewportScale"];
    let qualities = &fixture["limits"]["exportQuality"];

    for scale in scales["accepted"].as_array().unwrap() {
        let scale = scale.as_f64().unwrap() as f32;
        let facts = Arc::new(FakeFacts::default());
        let registry = registry(facts);
        let id = registry.create_session().unwrap();
        registry.seal_resources(id).unwrap();
        let device = scale.ceil() as u32;
        registry.resize_surface(id, device, device).unwrap();
        registry
            .set_viewport(id, 0.0, 0.0, scale, 1.0, 1.0, 1.0)
            .unwrap();
        registry.set_background(id, 0, 0, 1).unwrap();
        registry
            .apply_deltas(id, render_core::testing::tiny_scene_delta_v2().0)
            .unwrap();
        registry.geometry(id, 1, scale, true).unwrap();
        registry.wait_until_full(id, 1, 1.0).unwrap();
        for quality in qualities["accepted"].as_array().unwrap() {
            registry
                .export_node(id, 1, scale, 0, quality.as_u64().unwrap() as u32, true)
                .unwrap();
        }
        for quality in qualities["rejected"].as_array().unwrap() {
            assert_eq!(
                registry
                    .export_node(id, 1, scale, 0, quality.as_u64().unwrap() as u32, true,)
                    .unwrap_err(),
                INVALID_PAYLOAD.to_owned()
            );
        }
    }

    for scale in scales["rejected"].as_array().unwrap() {
        let facts = Arc::new(FakeFacts::default());
        let registry = registry(facts);
        let id = registry.create_session().unwrap();
        registry.seal_resources(id).unwrap();
        registry.resize_surface(id, 1, 1).unwrap();
        assert_eq!(
            registry.set_viewport(id, 0.0, 0.0, scale.as_f64().unwrap() as f32, 1.0, 1.0, 1.0,),
            Err(INVALID_PAYLOAD.to_owned())
        );
    }
}

#[test]
fn bulk_preflight_accepts_exact_record_cap_and_rejects_incremental_and_plus_one() {
    let fixture = wire_fixture();
    let accepted = fixture["limits"]["deltaRecords"]["accepted"]
        .as_array()
        .unwrap();
    let rejected = fixture["limits"]["deltaRecords"]["rejected"]
        .as_array()
        .unwrap();
    let exact_count = accepted[1].as_u64().unwrap() as u32;
    let zero_count = rejected[0].as_u64().unwrap() as u32;
    let plus_one_count = rejected[1].as_u64().unwrap() as u32;
    let one = render_core::testing::tiny_scene_delta_v2().0;
    let record = one[12..].to_vec();
    let mut exact = one[..12].to_vec();
    exact[6..10].copy_from_slice(&exact_count.to_le_bytes());
    for _ in 0..exact_count {
        exact.extend_from_slice(&record);
    }
    assert!(preflight_bulk_delta(&exact).is_ok());

    let mut zero = one.clone();
    zero[6..10].copy_from_slice(&zero_count.to_le_bytes());
    assert_eq!(preflight_bulk_delta(&zero), Err(INVALID_PAYLOAD));
    let mut plus_one = one.clone();
    plus_one[6..10].copy_from_slice(&plus_one_count.to_le_bytes());
    assert_eq!(preflight_bulk_delta(&plus_one), Err(INVALID_PAYLOAD));
    let mut incremental = one;
    incremental[12] = 2;
    assert_eq!(preflight_bulk_delta(&incremental), Err(INVALID_PAYLOAD));
}

#[cfg(target_os = "macos")]
mod metal {
    use super::*;
    use crate::platform::host::spawn_offscreen_render_host;
    use render_core::native_api::RenderHost;

    fn metal_available() -> bool {
        match spawn_offscreen_render_host() {
            Ok(host) => {
                host.shutdown();
                true
            }
            Err(_) => {
                eprintln!("detached_renderer::tests::metal: no Metal device; skipping");
                false
            }
        }
    }

    fn registry() -> Arc<DetachedRenderSessionRegistry<RenderHost>> {
        crate::production_detached_sessions()
    }

    #[test]
    fn production_offscreen_session_exports_non_transparent_amber_png() {
        if !metal_available() {
            return;
        }
        let state = Arc::new(crate::AppState {
            host: Mutex::new(None),
            canvas_outputs: Mutex::new(std::collections::HashMap::new()),
            detached_sessions: registry(),
            export_tickets: Arc::new(Mutex::new(std::collections::HashMap::new())),
            main_layer: Mutex::new(None),
            canvas_activity: Mutex::new(crate::canvas_activity::CanvasActivity::default()),
            native_webview: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_trace: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_watchdog: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_profile_trace: Mutex::new(None),
            #[cfg(debug_assertions)]
            native_trace_lifecycle: Arc::new(Mutex::new(())),
        });
        let detached_before = Arc::clone(&state.detached_sessions);
        let worker_state = Arc::clone(&state);

        // These guards are consultation tripwires. Detached routing must complete
        // while both exact production AppState visible fields remain locked by
        // this thread; reading either field would block the worker until timeout.
        let visible_host_guard = lock(&state.host);
        let visible_layer_guard = lock(&state.main_layer);
        let (done_tx, done_rx) = std::sync::mpsc::sync_channel(1);
        let worker = thread::spawn(move || {
            let registry = crate::detached_sessions_for_app_state(&worker_state);
            assert!(Arc::ptr_eq(&registry, &worker_state.detached_sessions));
            let session_id = registry.create_session().unwrap();
            registry
                .register_asset_rgba(session_id, 77, vec![255, 0, 0, 255], 1, 1)
                .unwrap();
            registry.seal_resources(session_id).unwrap();
            registry.resize_surface(session_id, 128, 128).unwrap();
            registry
                .set_viewport(session_id, 0.0, 0.0, 1.0, 128.0, 128.0, 1.0)
                .unwrap();
            registry.set_background(session_id, 0, 0, 1).unwrap();
            let (delta, root_id) = render_core::testing::tiny_scene_delta_v2();
            assert_eq!(registry.apply_deltas(session_id, delta).unwrap(), 0);
            let geometry = registry
                .geometry(session_id, root_id, 1.0, true)
                .unwrap()
                .expect("known root geometry");
            assert_eq!(geometry, [10, 10, 80, 60]);
            let evidence = registry.wait_until_full(session_id, 240, 30_000.0).unwrap();
            assert_eq!(evidence.status, RenderSettleStatus::Full);
            let png = registry
                .export_node(session_id, root_id, 1.0, 0, 100, true)
                .unwrap();
            assert!(png
                .artifact
                .bytes
                .starts_with(&[137, 80, 78, 71, 13, 10, 26, 10]));
            let (width, height, rgba) = render_core::testing::decode_png_rgba(&png.artifact.bytes);
            assert_eq!((width, height), (geometry[2] as u32, geometry[3] as u32));
            assert!(
                rgba.chunks_exact(4).any(|pixel| {
                    pixel[3] != 0 && (pixel[0] != 0 || pixel[1] != 0 || pixel[2] != 0)
                }),
                "exported root must contain visible amber pixels"
            );
            assert!(registry.destroy_session(session_id).unwrap());
            assert_eq!(registry.session(session_id).err().unwrap(), UNKNOWN_SESSION);
            registry.shutdown_all();
            assert_eq!(registry.create_session().unwrap_err(), SHUTDOWN);
            done_tx.send(()).unwrap();
        });

        let completed = done_rx.recv_timeout(Duration::from_secs(10));
        drop(visible_layer_guard);
        drop(visible_host_guard);
        worker.join().unwrap();
        assert!(
            completed.is_ok(),
            "production detached AppState routing consulted locked visible host/layer state"
        );
        assert!(lock(&state.host).is_none());
        assert!(lock(&state.main_layer).is_none());
        assert!(Arc::ptr_eq(&state.detached_sessions, &detached_before));
    }

    #[test]
    fn two_full_batches_release_the_four_host_cap_and_threads() {
        if !metal_available() {
            return;
        }
        let registry = registry();
        for batch in 0..2 {
            let ids = (0..4)
                .map(|_| registry.create_session().unwrap())
                .collect::<Vec<_>>();
            assert_eq!(registry.create_session().unwrap_err(), SESSION_CAP);
            for id in ids {
                assert!(registry.destroy_session(id).unwrap());
            }
            assert_eq!(
                registry.create_session().unwrap(),
                5 + (batch * 5),
                "next batch must be admitted after every prior host joins"
            );
            let extra_id = 5 + (batch * 5);
            assert!(registry.destroy_session(extra_id).unwrap());
        }
    }
}

/// A minimal well-formed program-definition payload (the programs contract's
/// byte layout): `wire_id`, a fill, no pass, no bleed, `source`, no inputs.
fn program_definition(wire_id: u32, source: &str) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&wire_id.to_le_bytes());
    bytes.extend_from_slice(&[0, 0, 0, 0]);
    bytes.extend_from_slice(&0f32.to_le_bytes());
    bytes.extend_from_slice(&(source.len() as u32).to_le_bytes());
    bytes.extend_from_slice(source.as_bytes());
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes
}

#[test]
fn program_registration_forwards_the_definition_before_the_seal() {
    let fixture = wire_fixture();
    let payload = hex_bytes(
        fixture["binary"]["registerProgram"]["payloadHex"]
            .as_str()
            .unwrap(),
    );
    let shared = super::wire::parse_register_program(&payload).unwrap();
    assert_eq!(shared.0, 0x0102_0304_0506_0708);
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    let definition = program_definition(7, "half4 main(float2 p) { return half4(1); }");
    let (prepared, bytes) = registry
        .prepare_program_registration(id, &definition)
        .unwrap();
    assert_eq!(
        registry
            .finish_program_registration(prepared, bytes)
            .unwrap(),
        ProgramRegistration::Registered
    );
    assert_eq!(lock(&facts.program_registrations).as_slice(), &[definition]);
    {
        let session = registry.session(id).unwrap();
        assert_eq!(lock(&session.state).entry_count, 1);
    }
    registry
        .register_program(id, shared.1)
        .expect_err("the fixture names wire id 7 again");
    registry.seal_resources(id).unwrap();
    assert_eq!(
        registry
            .register_program(id, &program_definition(8, "x"))
            .unwrap_err(),
        INVALID_PAYLOAD
    );
}

#[test]
fn program_registration_refuses_malformed_duplicate_and_oversized_without_host_work() {
    let facts = Arc::new(FakeFacts::default());
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    registry
        .register_program(id, &program_definition(1, "a"))
        .unwrap();
    let before = facts.calls.load(Ordering::SeqCst);
    // Same wire id twice in one session.
    assert_eq!(
        registry
            .register_program(id, &program_definition(1, "b"))
            .unwrap_err(),
        LIMIT
    );
    // Not the contract's shape: truncated, trailing byte, unknown role.
    let mut trailing = program_definition(2, "a");
    trailing.push(0);
    let mut role = program_definition(3, "a");
    role[4] = 9;
    for malformed in [vec![1, 0, 0], trailing, role] {
        assert_eq!(
            registry.register_program(id, &malformed).unwrap_err(),
            INVALID_PAYLOAD
        );
    }
    let oversized = program_definition(4, &"a".repeat(MAX_PROGRAM_DEFINITION_BYTES));
    assert_eq!(
        registry.register_program(id, &oversized).unwrap_err(),
        LIMIT
    );
    assert_eq!(facts.calls.load(Ordering::SeqCst), before);
    let session = registry.session(id).unwrap();
    assert_eq!(lock(&session.state).entry_count, 1);
}

#[test]
fn program_host_failure_rolls_back_and_terminalizes() {
    let facts = Arc::new(FakeFacts::default());
    facts.fail_registration.store(true, Ordering::SeqCst);
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    assert_eq!(
        registry
            .register_program(id, &program_definition(1, "a"))
            .unwrap_err(),
        HOST_DEAD
    );
    let session = registry.session(id).unwrap();
    let state = lock(&session.state);
    assert_eq!(state.phase, SessionPhase::Closing);
    assert_eq!(state.entry_count, 0);
}

fn hex_bytes(value: &str) -> Vec<u8> {
    (0..value.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&value[at..at + 2], 16).unwrap())
        .collect()
}

#[test]
fn a_refused_program_is_reported_and_keeps_the_session_usable() {
    let facts = Arc::new(FakeFacts::default());
    *lock(&facts.refuse_programs) = Some("error: unknown identifier 'x'".to_owned());
    let registry = registry(Arc::clone(&facts));
    let id = registry.create_session().unwrap();
    assert_eq!(
        registry
            .register_program(id, &program_definition(1, "a"))
            .unwrap(),
        ProgramRegistration::Refused {
            reason: "error: unknown identifier 'x'".to_owned()
        }
    );
    let session = registry.session(id).unwrap();
    {
        let state = lock(&session.state);
        assert_eq!(state.phase, SessionPhase::Created);
        assert_eq!(state.entry_count, 1);
    }
    registry.seal_resources(id).unwrap();
}

#[test]
fn the_refusal_reason_is_the_latest_store_message_for_that_wire_id_bounded() {
    let json = br#"[{"wireId":1,"message":"old"},{"wireId":2,"message":"other"},{"wireId":1,"message":"new"}]"#;
    assert_eq!(program_refusal_reason(json, Some(1)), "new");
    let fallback = "render-core refused the definition";
    assert_eq!(program_refusal_reason(json, Some(3)), fallback);
    assert_eq!(program_refusal_reason(b"not json", Some(1)), fallback);
    assert_eq!(program_refusal_reason(json, None), fallback);
    let long = format!(r#"[{{"wireId":1,"message":"{}"}}]"#, "e".repeat(2_000));
    assert_eq!(
        program_refusal_reason(long.as_bytes(), Some(1))
            .chars()
            .count(),
        MAX_PROGRAM_REFUSAL_REASON_CHARS
    );
}
