#![cfg(all(feature = "metal", not(target_os = "emscripten")))]

use proptest::prelude::*;
use render_core::native_api::{
    decode_frame_commit, decode_frame_commit_reply, FrameCommitOutcome, FrameCommitReply,
    HostConfig, OffscreenTarget, PresentedVisualIdentity, RenderDrivePolicy, RenderHost,
    FRAME_ERR_CONTEXT, FRAME_ERR_TRUNCATED, FRAME_MAGIC,
};
use render_core::render::Viewport;
#[cfg(feature = "test-seams")]
use render_core::trace::generated_schema_v2::TRACE_REASON_BROKEN_CAUSAL_LINEAGE;
use render_core::trace::generated_schema_v2::{
    encode_compact_frame_context_v2, CompactFrameContextV2, TraceRefV2, TRACE_ACTION_PRESENT,
    TRACE_ACTION_PROCESS, TRACE_PRODUCER_TS, TRACE_RECORD_KIND_CANVAS_EVENT,
    TRACE_RECORD_KIND_FRAME_SUMMARY, TRACE_RECORD_KIND_TRACE_CAPABILITIES, TRACE_SITE_CATALOG,
};
use render_core::trace::{
    DrainTraceSink, NativeTraceRuntime, TraceBatch, TraceRecord, TraceRecorderConfig,
};
use std::sync::Arc;

#[derive(serde::Deserialize)]
struct ReplyFixtureCase {
    name: String,
    hex: String,
}

#[derive(serde::Deserialize)]
struct ReplyFixture {
    cases: Vec<ReplyFixtureCase>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[test]
fn rust_packed_reply_fixture_covers_every_outcome_and_js_safe_bounds() {
    let safe = 9_007_199_254_740_991;
    let replies = [
        (
            "status-only",
            FrameCommitReply::terminal(-20, FrameCommitOutcome::StatusOnly),
        ),
        (
            "presented-safe-max",
            FrameCommitReply {
                status: 0,
                outcome: FrameCommitOutcome::Presented,
                presented: Some(PresentedVisualIdentity {
                    frame_id: safe,
                    input_seq: 7,
                    scene_revision: 12,
                    viewport_revision: 3,
                    presented_at_ms: 118.0,
                    demand: Some(render_core::trace::FrameDemand::Fresh),
                    contained_input_seq: 9,
                }),
                ticket: None,
                program_pointer_live: false,
            },
        ),
        (
            "superseded",
            FrameCommitReply::terminal(0, FrameCommitOutcome::Superseded),
        ),
        (
            "unpainted",
            FrameCommitReply::terminal(0, FrameCommitOutcome::Unpainted),
        ),
        (
            "unsupported",
            FrameCommitReply::terminal(0, FrameCommitOutcome::Unsupported),
        ),
        (
            "presented-unsafe-frame-id",
            FrameCommitReply {
                status: 0,
                outcome: FrameCommitOutcome::Presented,
                presented: Some(PresentedVisualIdentity {
                    frame_id: safe + 1,
                    input_seq: 7,
                    scene_revision: 12,
                    viewport_revision: 3,
                    presented_at_ms: 118.0,
                    demand: None,
                    contained_input_seq: 7,
                }),
                ticket: None,
                program_pointer_live: false,
            },
        ),
        ("pending", FrameCommitReply::pending(0, 42)),
        (
            "pending-program-pointer-live",
            FrameCommitReply::pending(0, 42).with_program_pointer_live(true),
        ),
    ];
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../apps/native/fixtures/frame-commit-reply-rust-pack.json");
    let fixture: ReplyFixture =
        serde_json::from_slice(&std::fs::read(path).expect("read Rust-packed reply fixture"))
            .expect("parse Rust-packed reply fixture");

    assert_eq!(fixture.cases.len(), replies.len());
    for ((expected_name, reply), actual) in replies.into_iter().zip(fixture.cases) {
        assert_eq!(actual.name, expected_name);
        assert_eq!(actual.hex, hex(&reply.pack()));
    }
}

#[test]
fn presented_reply_preserves_zero_based_scene_and_viewport_revisions() {
    for (scene_revision, viewport_revision) in [(0, 1), (1, 0), (0, 0)] {
        let reply = FrameCommitReply {
            status: 0,
            outcome: FrameCommitOutcome::Presented,
            presented: Some(PresentedVisualIdentity {
                frame_id: 2446,
                input_seq: 1,
                scene_revision,
                viewport_revision,
                presented_at_ms: 6.0,
                demand: Some(render_core::trace::FrameDemand::Continuation),
                contained_input_seq: 3,
            }),
            ticket: None,
            program_pointer_live: false,
        };
        assert_eq!(decode_frame_commit_reply(&reply.pack()), Some(reply));
    }
}

#[test]
fn present_trace_distinguishes_zero_revisions_from_missing_context() {
    let mut record = TraceRecord::new(TRACE_RECORD_KIND_CANVAS_EVENT, 1, 1);
    record.action_id = TRACE_ACTION_PRESENT;
    record.native_frame_id = 1;
    record.input_seq = 1;
    record.context_flags = 0x07;
    let identity = record
        .presented_visual_identity()
        .expect("initial revisions are present");
    assert_eq!(identity.scene_revision, 0);
    assert_eq!(identity.viewport_revision, 0);
    for flags in [0, 1, 2, 3, 4, 5, 6] {
        record.context_flags = flags;
        assert_eq!(record.presented_visual_identity(), None);
    }
}

const HEADER_BYTES: usize = 12;
const VERSION_V1: u16 = 1;
const VERSION_V2: u16 = 2;
const CLEAN_MODIFIERS: u8 = 8;

#[test]
fn native_frame_trace_runtime_is_structurally_debug_only() {
    let host = include_str!("../src/native_api/host.rs");
    let render_loop = include_str!("../src/native_api/loop.rs");
    let messages = include_str!("../src/native_api/messages.rs");

    assert!(host.contains("#[cfg(debug_assertions)]\nuse crate::trace::NativeTraceRuntime;"));
    assert!(host.contains("#[cfg(debug_assertions)]\n    pub fn spawn_with_trace"));
    assert!(render_loop.contains("#[cfg(debug_assertions)]\nstruct RenderTraceState"));
    assert!(render_loop.contains("#[cfg(debug_assertions)] trace: Option<NativeTraceRuntime>"));
    assert!(messages
        .contains("#[cfg(debug_assertions)]\n        context: Option<CompactFrameContextV2>"));
}

fn frame(version: u16, context: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&FRAME_MAGIC.to_le_bytes());
    bytes.extend_from_slice(&version.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&(context.len() as u32).to_le_bytes());
    bytes.extend_from_slice(context);
    bytes.push(CLEAN_MODIFIERS);
    bytes.extend_from_slice(&[0, 0, 0]);
    bytes.extend_from_slice(&0u32.to_le_bytes());
    bytes
}

fn full_context() -> CompactFrameContextV2 {
    CompactFrameContextV2 {
        commit_ref: TraceRefV2 {
            producer_id: 1,
            producer_seq: 101,
        },
        cause_ref: Some(TraceRefV2 {
            producer_id: 5,
            producer_seq: 202,
        }),
        scene_revision: Some(303),
        viewport_revision: Some(404),
        input_seq: Some(505),
        gesture_seq: Some(606),
        scenario_step_seq: Some(707),
    }
}

fn context_with(producer_seq: u64, viewport_revision: u64) -> CompactFrameContextV2 {
    CompactFrameContextV2 {
        commit_ref: TraceRefV2 {
            producer_id: TRACE_PRODUCER_TS,
            producer_seq,
        },
        cause_ref: None,
        scene_revision: Some(303),
        viewport_revision: Some(viewport_revision),
        input_seq: Some(505),
        gesture_seq: Some(606),
        scenario_step_seq: Some(707),
    }
}

fn background_frame(context: &CompactFrameContextV2) -> Vec<u8> {
    colored_background_frame(context, 0x00fa_fafa)
}

fn colored_background_frame(context: &CompactFrameContextV2, color: u32) -> Vec<u8> {
    let compact = encode_compact_frame_context_v2(context).unwrap();
    let mut background = Vec::new();
    background.extend_from_slice(&color.to_le_bytes());
    background.extend_from_slice(&0x00e0_e0e0u32.to_le_bytes());
    background.extend_from_slice(&1u32.to_le_bytes());
    frame_with_record(VERSION_V2, &compact, 4, &background)
}

fn clean_frame(context: &CompactFrameContextV2) -> Vec<u8> {
    let compact = encode_compact_frame_context_v2(context).unwrap();
    frame(VERSION_V2, &compact)
}

#[cfg(feature = "test-seams")]
fn clean_v1_frame() -> Vec<u8> {
    frame(VERSION_V1, &[])
}

fn drain_records(sink: &DrainTraceSink) -> Vec<render_core::trace::TraceRecord> {
    sink.drain(TraceBatch::MAX_BATCH_BYTES)
        .into_iter()
        .flat_map(|batch| batch.decode().expect("valid trace batch"))
        .collect()
}

#[test]
fn native_runtime_transports_capability_before_the_first_frame_record() {
    // This catches a recorder-local capability that is omitted or reordered at
    // the native sink boundary.
    let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        render_core::trace::generated_schema_v2::TRACE_PRIORITY_PERFORMANCE,
        7,
    ));
    assert_eq!(
        runtime.drain_point(64 * 1024),
        render_core::trace::TraceSinkStatus::Accepted
    );

    let records = drain_records(&sink);
    assert_eq!(
        records[0].record_kind_id,
        TRACE_RECORD_KIND_TRACE_CAPABILITIES
    );
    assert_eq!(records[0].producer_seq, 1);
    assert_eq!(records[1].record_kind_id, TRACE_RECORD_KIND_FRAME_SUMMARY);
    assert_eq!(records[1].producer_seq, 2);
}

fn frame_with_record(version: u16, context: &[u8], tag: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&FRAME_MAGIC.to_le_bytes());
    bytes.extend_from_slice(&version.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&(context.len() as u32).to_le_bytes());
    bytes.extend_from_slice(context);
    bytes.push(tag);
    bytes.extend_from_slice(&[0, 0, 0]);
    bytes.extend_from_slice(&(body.len() as u32).to_le_bytes());
    bytes.extend_from_slice(body);
    bytes
}

#[test]
fn v1_has_no_context_and_v2_round_trips_the_exact_context() {
    let v1 = frame(VERSION_V1, &[]);
    let decoded_v1 = decode_frame_commit(&v1).expect("v1 frame");
    assert_eq!(decoded_v1.context, None);
    assert_eq!(decoded_v1.records.count(), 1);

    let context = full_context();
    let encoded = encode_compact_frame_context_v2(&context).expect("compact context");
    let v2 = frame(VERSION_V2, &encoded);
    let decoded_v2 = decode_frame_commit(&v2).expect("v2 frame");
    assert_eq!(decoded_v2.context, Some(context));
    assert_eq!(decoded_v2.records.count(), 1);
}

#[test]
fn malformed_context_and_trailing_frame_bytes_reject_the_whole_frame() {
    let context = encode_compact_frame_context_v2(&full_context()).unwrap();
    let mut wrong_length = frame(VERSION_V2, &context);
    wrong_length[8..12].copy_from_slice(&((context.len() + 1) as u32).to_le_bytes());
    assert_eq!(
        decode_frame_commit(&wrong_length).unwrap_err(),
        FRAME_ERR_CONTEXT
    );

    let mut trailing = frame(VERSION_V1, &[]);
    trailing.push(0);
    assert_eq!(
        decode_frame_commit(&trailing).unwrap_err(),
        FRAME_ERR_TRUNCATED
    );
}

#[test]
fn traced_render_host_links_process_frame_summary_and_present_to_the_ts_commit() {
    let sink = Arc::new(DrainTraceSink::new(16, 64 * 1024));
    let runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 32.0,
        surface_h: 32.0,
        ..Viewport::default()
    };
    let Ok(host) = RenderHost::spawn_with_trace(
        || OffscreenTarget::build_metal(32, 32),
        HostConfig {
            viewport,
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Autonomous,
        },
        runtime,
    ) else {
        eprintln!("trace_frame_commit: no Metal device; skipping traced host integration");
        return;
    };
    let context = full_context();
    let compact = encode_compact_frame_context_v2(&context).unwrap();
    let mut background = Vec::new();
    background.extend_from_slice(&0x00fa_fafau32.to_le_bytes());
    background.extend_from_slice(&0x00e0_e0e0u32.to_le_bytes());
    background.extend_from_slice(&1u32.to_le_bytes());
    let bytes = frame_with_record(VERSION_V2, &compact, 4, &background);

    assert_eq!(host.frame_commit(bytes).expect("frame commit reply"), 0);
    let _ = host
        .sample_pixels(0, 0, 1, 1)
        .expect("pixel readback completes drawing");
    host.shutdown();

    let records: Vec<_> = sink
        .drain(TraceBatch::MAX_BATCH_BYTES)
        .into_iter()
        .flat_map(|batch| batch.decode().expect("valid trace batch"))
        .collect();
    let process = records
        .iter()
        .find(|record| record.site_id == TRACE_SITE_CATALOG[4].id)
        .expect("native process evidence");
    let summary = records
        .iter()
        .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
        .expect("native frame summary");
    let present = records
        .iter()
        .find(|record| record.action_id == TRACE_ACTION_PRESENT)
        .expect("native present evidence");

    assert_eq!(process.record_kind_id, TRACE_RECORD_KIND_CANVAS_EVENT);
    assert_eq!(process.action_id, TRACE_ACTION_PROCESS);
    for record in [process, summary, present] {
        assert_eq!(record.cause_count, 1);
        assert_eq!(record.cause_refs[0].producer_id, TRACE_PRODUCER_TS);
        assert_eq!(
            record.cause_refs[0].producer_seq,
            context.commit_ref.producer_seq
        );
        assert_eq!(record.viewport_revision, context.viewport_revision.unwrap());
    }
    assert_ne!(summary.native_frame_id, 0);
    assert_eq!(summary.native_frame_id, present.native_frame_id);
    assert_eq!(
        present.presented_visual_identity(),
        Some(render_core::trace::PresentedVisualIdentity {
            frame_id: present.native_frame_id,
            input_seq: context.input_seq.unwrap(),
            scene_revision: context.scene_revision.unwrap(),
            viewport_revision: context.viewport_revision.unwrap(),
            presented_at_ms: present.monotonic_ms as f64,
            demand: None,
            contained_input_seq: context.input_seq.unwrap(),
        })
    );
}

#[test]
fn offscreen_render_cannot_confirm_a_displayed_input() {
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 32.0,
        surface_h: 32.0,
        ..Viewport::default()
    };
    let Ok(host) = RenderHost::spawn(
        || OffscreenTarget::build_metal(32, 32),
        HostConfig {
            viewport,
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Autonomous,
        },
    ) else {
        eprintln!("trace_frame_commit: no Metal device; skipping presented reply");
        return;
    };
    let context = full_context();
    let ack = host
        .frame_commit_presented(background_frame(&context))
        .expect("applied frame ack");
    let ack = decode_frame_commit_reply(&ack).expect("ack reply wire");
    assert_eq!(ack.status, 0);
    // The autonomous renderer may have finished before the caller wakes up
    // after the acknowledgement. Either path must report the offscreen target.
    let decoded = if ack.outcome == FrameCommitOutcome::Pending {
        let reply = host
            .frame_presentation(ack.ticket.expect("presentation ticket"))
            .expect("post-present reply");
        decode_frame_commit_reply(&reply).expect("present reply wire")
    } else {
        assert!(ack.ticket.is_none());
        ack
    };

    assert_eq!(decoded.status, 0);
    assert_eq!(decoded.outcome, FrameCommitOutcome::Unsupported);
    assert!(decoded.presented.is_none());

    let no_op_context = context_with(102, context.viewport_revision.unwrap());
    let no_op = host
        .frame_commit_presented(background_frame(&no_op_context))
        .expect("no-op commit reply");
    let no_op = decode_frame_commit_reply(&no_op).expect("no-op reply wire");
    assert_eq!(no_op.status, 0);
    assert_eq!(no_op.outcome, FrameCommitOutcome::Unpainted);
    assert!(no_op.presented.is_none());

    let rejected_context = context_with(103, context.viewport_revision.unwrap());
    let compact = encode_compact_frame_context_v2(&rejected_context).unwrap();
    let rejected = host
        .frame_commit_presented(frame_with_record(VERSION_V2, &compact, 1, &[0; 12]))
        .expect("rejected delta reply");
    let rejected = decode_frame_commit_reply(&rejected).expect("rejected reply wire");
    assert!(rejected.status < 0);
    assert_eq!(rejected.outcome, FrameCommitOutcome::StatusOnly);
    assert!(rejected.presented.is_none());

    let unknown = host
        .frame_presentation(u64::MAX)
        .expect("unknown ticket reply");
    let unknown = decode_frame_commit_reply(&unknown).expect("unknown ticket wire");
    assert_eq!(unknown.outcome, FrameCommitOutcome::Superseded);
    host.shutdown();
}

#[test]
fn frame_commit_presented_acknowledges_before_any_present() {
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 32.0,
        surface_h: 32.0,
        ..Viewport::default()
    };
    // Explicit drive paints only on request: a commit acknowledged here was
    // necessarily acknowledged without waiting for its frame to be shown.
    let Ok(host) = RenderHost::spawn(
        || OffscreenTarget::build_metal(32, 32),
        HostConfig {
            viewport,
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Explicit,
        },
    ) else {
        eprintln!("trace_frame_commit: no Metal device; skipping early acknowledgement");
        return;
    };
    let first = full_context();
    let first = decode_frame_commit_reply(
        &host
            .frame_commit_presented(background_frame(&first))
            .expect("first ack"),
    )
    .expect("first ack wire");
    let second_context = CompactFrameContextV2 {
        input_seq: Some(506),
        ..context_with(104, 405)
    };
    let second = decode_frame_commit_reply(
        &host
            .frame_commit_presented(colored_background_frame(&second_context, 0x0010_2030))
            .expect("second ack"),
    )
    .expect("second ack wire");
    assert_eq!(first.outcome, FrameCommitOutcome::Pending);
    assert_eq!(second.outcome, FrameCommitOutcome::Pending);

    // Replaced before it was shown: the first commit resolves superseded.
    let first = decode_frame_commit_reply(
        &host
            .frame_presentation(first.ticket.unwrap())
            .expect("first presentation"),
    )
    .expect("first presentation wire");
    assert_eq!(first.outcome, FrameCommitOutcome::Superseded);

    // The legacy viewport setter shares the same mutation owner as a frame
    // record. Re-delivering the current camera cannot replace the second input.
    host.set_viewport(0., 0., 1., 32., 32., 1.).unwrap();
    host.wait_until_full(8, 1_000.0)
        .expect("explicit render settles");
    let second = decode_frame_commit_reply(
        &host
            .frame_presentation(second.ticket.unwrap())
            .expect("second presentation"),
    )
    .expect("second presentation wire");
    assert_eq!(second.outcome, FrameCommitOutcome::Unsupported);
    assert!(second.presented.is_none());
    host.shutdown();
}

#[test]
fn explicit_drive_correlates_every_commit_accepted_before_one_present() {
    let sink = Arc::new(DrainTraceSink::new(32, 128 * 1024));
    let runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 32.0,
        surface_h: 32.0,
        ..Viewport::default()
    };
    let Ok(host) = RenderHost::spawn_with_trace(
        || OffscreenTarget::build_metal(32, 32),
        HostConfig {
            viewport,
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Explicit,
        },
        runtime,
    ) else {
        eprintln!("trace_frame_commit: no Metal device; skipping explicit correlation");
        return;
    };

    assert_eq!(
        host.frame_commit(background_frame(&context_with(101, 404))),
        Ok(0)
    );
    assert_eq!(
        host.frame_commit(clean_frame(&context_with(102, 405))),
        Ok(0)
    );
    host.wait_until_full(8, 1_000.0)
        .expect("explicit render settles");
    host.shutdown();

    let records = drain_records(&sink);
    let summary = records
        .iter()
        .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
        .expect("frame summary");
    assert_eq!(summary.cause_count, 2);
    assert_eq!(summary.cause_refs[0].producer_seq, 101);
    assert_eq!(summary.cause_refs[1].producer_seq, 102);
    assert_eq!(summary.sample_total, 2);
    assert_eq!(summary.sample_digest, 7_297_973_362_663_496);
    assert_eq!(summary.viewport_revision, 405);
}

#[cfg(feature = "test-seams")]
#[test]
fn autonomous_drive_drains_an_accepted_burst_before_presenting() {
    let sink = Arc::new(DrainTraceSink::new(32, 128 * 1024));
    let runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 32.0,
        surface_h: 32.0,
        ..Viewport::default()
    };
    let Ok(host) = RenderHost::spawn_with_trace(
        || OffscreenTarget::build_metal(32, 32),
        HostConfig {
            viewport,
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Autonomous,
        },
        runtime,
    ) else {
        eprintln!("trace_frame_commit: no Metal device; skipping autonomous correlation");
        return;
    };

    assert_eq!(
        host.frame_commit_burst_for_test(vec![
            background_frame(&context_with(201, 504)),
            clean_frame(&context_with(202, 505)),
        ]),
        Ok(vec![0, 0]),
    );
    let _ = host
        .sample_pixels(0, 0, 1, 1)
        .expect("pixel readback completes drawing");
    host.shutdown();

    let records = drain_records(&sink);
    let summary = records
        .iter()
        .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
        .expect("frame summary");
    assert_eq!(summary.cause_count, 2);
    assert_eq!(summary.cause_refs[0].producer_seq, 201);
    assert_eq!(summary.cause_refs[1].producer_seq, 202);
    assert_eq!(summary.sample_total, 2);
    assert_eq!(summary.viewport_revision, 505);
}

#[cfg(feature = "test-seams")]
#[test]
fn autonomous_drive_preserves_mixed_v2_v1_lineage_before_presenting() {
    let sink = Arc::new(DrainTraceSink::new(32, 128 * 1024));
    let runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: 32.0,
        surface_h: 32.0,
        ..Viewport::default()
    };
    let Ok(host) = RenderHost::spawn_with_trace(
        || OffscreenTarget::build_metal(32, 32),
        HostConfig {
            viewport,
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Autonomous,
        },
        runtime,
    ) else {
        eprintln!("trace_frame_commit: no Metal device; skipping mixed v1/v2 correlation");
        return;
    };

    assert_eq!(
        host.frame_commit_burst_for_test(vec![
            background_frame(&context_with(301, 604)),
            clean_v1_frame(),
        ]),
        Ok(vec![0, 0]),
    );
    let _ = host
        .sample_pixels(0, 0, 1, 1)
        .expect("pixel readback completes drawing");
    host.shutdown();

    let records = drain_records(&sink);
    let summary = records
        .iter()
        .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
        .expect("mixed-lineage frame summary");
    assert_eq!(summary.reason_id, TRACE_REASON_BROKEN_CAUSAL_LINEAGE);
    assert_eq!(summary.cause_count, 1);
    assert_eq!(summary.cause_refs[0].producer_seq, 301);
    assert_eq!(summary.sample_total, 2);
    assert_eq!(summary.context_flags, 0);
    assert!(records.iter().any(|record| {
        record.site_id == TRACE_SITE_CATALOG[4].id
            && record.reason_id == TRACE_REASON_BROKEN_CAUSAL_LINEAGE
            && record.count == 1
    }));
}

#[test]
fn full_and_closed_trace_sinks_never_reject_a_valid_frame_commit() {
    for (label, sink, close) in [
        ("full", Arc::new(DrainTraceSink::new(0, 0)), false),
        ("closed", Arc::new(DrainTraceSink::new(16, 64 * 1024)), true),
    ] {
        if close {
            sink.close();
        }
        let runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink);
        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: 16.0,
            surface_h: 16.0,
            ..Viewport::default()
        };
        let Ok(host) = RenderHost::spawn_with_trace(
            || OffscreenTarget::build_metal(16, 16),
            HostConfig {
                viewport,
                budget: None,
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Autonomous,
            },
            runtime,
        ) else {
            eprintln!("trace_frame_commit: no Metal device; skipping {label}-sink integration");
            return;
        };
        let compact = encode_compact_frame_context_v2(&full_context()).unwrap();
        let background = [0u8; 12];

        assert_eq!(
            host.frame_commit(frame_with_record(VERSION_V2, &compact, 4, &background))
                .expect("trace backpressure must not reject rendering"),
            0,
            "{label} sink",
        );
        let _ = host
            .read_frame_metrics()
            .expect("render loop remains responsive under trace backpressure");
        host.shutdown();
    }
}

proptest! {
    #[test]
    fn arbitrary_binary_input_never_panics(bytes in prop::collection::vec(any::<u8>(), 0..512)) {
        let _ = decode_frame_commit(&bytes);
    }

    #[test]
    fn any_accepted_frame_consumes_exactly_the_declared_records(
        context in prop::collection::vec(any::<u8>(), 0..80),
        tail in prop::collection::vec(any::<u8>(), 0..80),
    ) {
        let mut bytes = Vec::with_capacity(HEADER_BYTES + context.len() + tail.len());
        bytes.extend_from_slice(&FRAME_MAGIC.to_le_bytes());
        bytes.extend_from_slice(&VERSION_V2.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&(context.len() as u32).to_le_bytes());
        bytes.extend_from_slice(&context);
        bytes.extend_from_slice(&tail);
        if let Ok(decoded) = decode_frame_commit(&bytes) {
            prop_assert_eq!(decoded.records.count(), 0);
            prop_assert!(tail.is_empty());
        }
    }
}
