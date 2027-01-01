//! Pass only identities in the active scope. The native output history owns
//! the submission and texture lifetimes, including delayed Metal callbacks.
use std::time::Duration;

use crate::native_api::ClockTime;

use super::{
    CameraOrder, CameraPose, FrameOutput, OutputHistory, OutputKind, ProjectionMode,
    ProjectionRequest, SceneSnapshot, SubmissionStatus, TextureShape, CAMERA_EVENT_CLOCK_MARGIN_MS,
};
use crate::render::{background::CameraGrid, BackgroundState};

#[repr(C)]
struct Scene {
    ordinal: u64,
    pose: CameraPose,
    order: CameraOrder,
    event_ms: ClockTime,
}

impl From<SceneSnapshot> for Scene {
    fn from(snapshot: SceneSnapshot) -> Self {
        Self {
            ordinal: snapshot.ordinal,
            pose: snapshot.pose,
            order: snapshot.order,
            event_ms: snapshot.event_ms.into(),
        }
    }
}

#[repr(C)]
struct Output {
    scene: Scene,
    pose: CameraPose,
    order: CameraOrder,
    frontier_ms: ClockTime,
    revision: u64,
    exact: bool,
}

impl From<FrameOutput> for Output {
    fn from(output: FrameOutput) -> Self {
        let (revision, frontier_ms, exact) = match output.kind {
            OutputKind::Exact => (0, None, true),
            OutputKind::Projection {
                revision,
                native_frontier_ms,
            } => (revision, native_frontier_ms, false),
        };
        Self {
            scene: output.snapshot.into(),
            pose: output.pose,
            order: output.order,
            frontier_ms: frontier_ms.into(),
            revision,
            exact,
        }
    }
}

#[repr(C)]
struct Request {
    pose: CameraPose,
    order: CameraOrder,
    frontier_ms: ClockTime,
    revision: u64,
    valid: bool,
}

#[repr(C)]
struct History {
    visible: Output,
    previous: Output,
    last_exact_ordinal: u64,
    has_visible: bool,
    has_previous: bool,
    skipped: bool,
    retried: bool,
}

#[repr(C)]
struct DrawShape {
    width: usize,
    height: usize,
    format: usize,
}

impl From<TextureShape> for DrawShape {
    fn from(shape: TextureShape) -> Self {
        Self {
            width: shape.width,
            height: shape.height,
            format: shape.format.0,
        }
    }
}

#[repr(C)]
struct ProjectionGrid {
    dots: [f32; 4],
    opacity: f32,
}

const _: () = {
    assert!(std::mem::size_of::<Scene>() == 64);
    assert!(std::mem::size_of::<Output>() == 136);
    assert!(std::mem::size_of::<Request>() == 72);
    assert!(std::mem::size_of::<History>() == 288);
};

unsafe extern "C" {
    fn crystal_metal_output_permits(
        output: *const Output,
        latest: *const Request,
        history: *const History,
        mode: u8,
        clock_margin: f64,
    ) -> bool;
    fn crystal_metal_drawable_encoding(
        target: *const DrawShape,
        scene: *const DrawShape,
        transform: *const [f32; 3],
        projected: bool,
    ) -> u8;
    fn crystal_metal_projection_uniform(
        transform: *const [f32; 3],
        background: u32,
        dot: u32,
        grid: *const ProjectionGrid,
        rim: *const [f32; 4],
        overview: *const [f32; 4],
        out: *mut [[f32; 4]; 7],
    );
    fn crystal_metal_output_unknown_wait(
        first: bool,
        exact: bool,
        offer_age_ns: u64,
        scene_age_ns: u64,
        grace_ns: u64,
        wait_ns: *mut u64,
    ) -> bool;
}

pub(super) fn unknown_wait(
    first: bool,
    exact: bool,
    offer_age: Duration,
    scene_age: Option<Duration>,
    grace: Duration,
) -> Option<Duration> {
    let nanos = |age: Duration| u64::try_from(age.as_nanos()).unwrap_or(u64::MAX);
    let mut wait_ns = 0;
    let ready = crate::blood::checked(|| unsafe {
        crystal_metal_output_unknown_wait(
            first,
            exact,
            nanos(offer_age),
            scene_age.map_or(u64::MAX, nanos),
            nanos(grace),
            &mut wait_ns,
        )
    });
    ready.then(|| Duration::from_nanos(wait_ns))
}

pub(super) enum DrawableEncoding {
    Copy,
    Reproject([f32; 3]),
}

pub(super) fn drawable_encoding(
    target: TextureShape,
    scene: TextureShape,
    projection: Option<[f32; 3]>,
) -> Option<DrawableEncoding> {
    let target = target.into();
    let scene = scene.into();
    let transform = projection.unwrap_or([1., 0., 0.]);
    let encoding = crate::blood::checked(|| unsafe {
        crystal_metal_drawable_encoding(&target, &scene, &transform, projection.is_some())
    });
    match encoding {
        0 => None,
        1 => Some(DrawableEncoding::Copy),
        2 => Some(DrawableEncoding::Reproject(transform)),
        _ => unreachable!("invalid drawable encoding {encoding}"),
    }
}

pub(super) fn projection_uniform(
    transform: [f32; 3],
    background: &BackgroundState,
    grid: CameraGrid,
    rim: [f32; 4],
    overview: [f32; 4],
) -> [[f32; 4]; 7] {
    let grid = ProjectionGrid {
        dots: grid.dots,
        opacity: grid.opacity,
    };
    let mut uniform = [[0.; 4]; 7];
    crate::blood::checked(|| unsafe {
        crystal_metal_projection_uniform(
            &transform,
            background.bg_color,
            background.dot_color,
            &grid,
            &rim,
            &overview,
            &mut uniform,
        )
    });
    uniform
}

pub(super) fn permits(
    history: &OutputHistory,
    output: FrameOutput,
    latest: Option<ProjectionRequest>,
    mode: ProjectionMode,
) -> bool {
    let scope = output.snapshot.scope;
    let last_exact = history.last_exact.filter(|(exact, _)| exact.scope == scope);
    let visible = history.visible_or_pending(scope);
    let previous = history
        .last_submission
        .filter(|(previous, _)| previous.output.snapshot.scope == scope);
    let latest = latest.filter(|latest| latest.scope == scope);
    let history = History {
        visible: visible.unwrap_or(output).into(),
        previous: previous
            .map_or(output, |(previous, _)| previous.output)
            .into(),
        last_exact_ordinal: last_exact.map_or(0, |(exact, _)| exact.ordinal),
        has_visible: visible.is_some(),
        has_previous: previous.is_some(),
        skipped: previous.is_some_and(|(_, status)| status == SubmissionStatus::Skipped),
        retried: previous.is_some_and(|(previous, _)| previous.retried),
    };
    let request = Request {
        pose: latest.map_or(output.pose, |latest| latest.pose),
        order: latest.map_or(output.order, |latest| latest.order),
        frontier_ms: latest.and_then(|latest| latest.native_frontier_ms).into(),
        revision: latest.map_or(0, |latest| latest.revision),
        valid: latest.is_some(),
    };
    let output = output.into();
    crate::blood::checked(|| unsafe {
        crystal_metal_output_permits(
            &output,
            &request,
            &history,
            mode as u8,
            CAMERA_EVENT_CLOCK_MARGIN_MS,
        )
    })
}
