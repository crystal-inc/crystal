//! The native host carries an export's program time and its raw-RGBA format
//! across the render-thread message boundary: `Msg::ExportNode`'s request is
//! the same `NodeExportRequest` the engine runs, `time_s` included.
#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_PROGRAM, SECTION_BIT_FILLS,
    UPSERT_CORE_SIZE,
};
use render_core::native_api::{
    BuiltTarget, HostConfig, OffscreenTarget, RenderDrivePolicy, RenderHost,
};
use render_core::platform::metal;
use render_core::render::programs::REGISTER_PROGRAM_OK;
use render_core::render::{ExportOutcome, NodeExportRequest, Viewport};

const SIZE: i32 = 256;
const PROGRAM: u32 = 9;
const TIME_FILL: &str = "half4 main(float2 p) { return half4(fract(time), 0, 0, 1); }";

fn spawn_offscreen_host() -> Option<RenderHost> {
    metal::offscreen_pair(64, 64)?;
    RenderHost::spawn(
        || {
            let (ctx, screen) = metal::offscreen_pair(SIZE, SIZE)?;
            Some(BuiltTarget {
                ctx,
                screen,
                target: Box::new(OffscreenTarget),
                resize: Box::new(metal::offscreen_surface),
            })
        },
        HostConfig {
            viewport: Viewport {
                scale: 1.0,
                dpr: 1.0,
                surface_w: SIZE as f32,
                surface_h: SIZE as f32,
                ..Viewport::default()
            },
            budget: None,
            frame_budget_ms: 16.0,
            render_drive: RenderDrivePolicy::Autonomous,
        },
    )
    .ok()
}

/// A fill program definition (the shared contract's layout), no knobs, no pass.
fn definition(wire_id: u32, source: &str) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&wire_id.to_le_bytes());
    b.extend_from_slice(&[0, 0, 0, 0]);
    b.extend_from_slice(&0.0f32.to_le_bytes());
    b.extend_from_slice(&(source.len() as u32).to_le_bytes());
    b.extend_from_slice(source.as_bytes());
    b.extend_from_slice(&0u16.to_le_bytes());
    b
}

/// A bulk delta of one visible 40×40 rect (id 1) filled by program `PROGRAM`.
fn program_rect_scene() -> Vec<u8> {
    let mut fills = Vec::new();
    fills.extend_from_slice(&1u16.to_le_bytes());
    fills.extend_from_slice(&[1, BLEND_NORMAL, 0, 0]);
    fills.extend_from_slice(&1.0f32.to_le_bytes());
    fills.push(PAINT_PROGRAM);
    fills.extend_from_slice(&PROGRAM.to_le_bytes());
    fills.extend_from_slice(&0u16.to_le_bytes());
    fills.extend_from_slice(&0u16.to_le_bytes());
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&1u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_RECT;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&10.0f32.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&10.0f32.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&40.0f32.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&40.0f32.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_FILLS.to_le_bytes());
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&1u32.to_le_bytes());
    bytes.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    bytes.extend_from_slice(&[OP_UPSERT, 0, 0, 0]);
    bytes.extend_from_slice(&((core.len() + fills.len()) as u32).to_le_bytes());
    bytes.extend_from_slice(&core);
    bytes.extend_from_slice(&fills);
    bytes
}

/// Raw RGBA of node 1 at `time_s`, through the host: `(bytes, width, height)`.
fn export_raw_at(host: &RenderHost, time_s: f32) -> (Vec<u8>, i32, i32) {
    let outcome = host
        .begin_node_export(NodeExportRequest {
            node_id: 1,
            scale: 1.0,
            format: 2,
            quality: 100,
            contents_only: true,
            time_s,
        })
        .expect("host alive")
        .wait()
        .expect("host alive");
    match outcome {
        ExportOutcome::Completed(artifact) => {
            let [_, _, w, h] = artifact.node_geometry.expect("node geometry");
            (artifact.bytes.clone(), w, h)
        }
        other => panic!("expected a completed export, got {other:?}"),
    }
}

#[test]
fn the_native_host_exports_a_node_at_a_program_time_as_raw_rgba() {
    let Some(host) = spawn_offscreen_host() else {
        eprintln!("no Metal device; skipping");
        return;
    };
    // The loop paints only once the host has a background.
    host.set_background(0xF6F7F8, 0xE0E0E0, 1).unwrap();
    assert_eq!(
        host.register_program(definition(PROGRAM, TIME_FILL))
            .unwrap(),
        REGISTER_PROGRAM_OK
    );
    assert_eq!(host.apply_deltas(program_rect_scene()).unwrap(), 0);

    let (start, w, h) = export_raw_at(&host, 0.0);
    assert_eq!((w, h), (40, 40));
    assert_eq!(start.len(), (w * h * 4) as usize, "w·h·4 raw bytes");
    let centre = ((20 * w + 20) * 4) as usize;
    assert_eq!(&start[centre..centre + 4], &[0, 0, 0, 255], "time 0");

    let (half, _, _) = export_raw_at(&host, 0.5);
    let red = half[centre];
    assert!(
        red.abs_diff(128) <= 2,
        "time 0.5 crosses the host, got red {red}"
    );
    assert_eq!(half[centre + 3], 255);

    host.shutdown();
}
