//! Latest camera input for the native presenter. The ordered frame stream
//! still owns the scene and renderer state. This mailbox carries only a
//! complete camera, so a busy renderer cannot delay its replacement.

use std::sync::{Mutex, OnceLock};

#[cfg(desktop_zoom_preview)]
use crate::render::Viewport;

#[cfg(target_os = "macos")]
use super::camera_gesture::{CameraGesture, CameraMotion};

#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(C)]
pub(crate) struct CameraPose([f32; 6]);

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_metal_pose_valid(pose: *const CameraPose) -> bool;
    fn crystal_metal_camera_projection(
        source: *const CameraPose,
        destination: *const CameraPose,
        identity: bool,
        zoom: bool,
        out: *mut [f32; 3],
    ) -> bool;
    fn crystal_metal_overlay_view(
        source: *const CameraPose,
        transform: *const [f32; 3],
        out: *mut CameraPose,
    );
}

impl CameraPose {
    #[cfg(feature = "blood")]
    pub(crate) fn new(values: [f32; 6]) -> Option<Self> {
        let pose = Self(values);
        crate::blood::checked(|| unsafe { crystal_metal_pose_valid(&pose) }).then_some(pose)
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn new(values: [f32; 6]) -> Option<Self> {
        let [_, _, zoom, width, height, dpr] = values;
        (values.iter().all(|v| v.is_finite())
            && zoom > 0.
            && dpr > 0.
            && (zoom * dpr).is_finite()
            && width > 0.
            && height > 0.)
            .then_some(Self(values))
    }

    #[cfg(desktop_zoom_preview)]
    pub(crate) fn from_viewport(view: Viewport) -> Self {
        Self([
            view.tx,
            view.ty,
            view.scale,
            view.surface_w,
            view.surface_h,
            view.dpr,
        ])
    }

    #[cfg(all(target_os = "macos", any(test, not(feature = "blood"))))]
    pub(super) fn values(self) -> [f32; 6] {
        self.0
    }

    #[cfg(all(feature = "metal", target_os = "macos"))]
    pub(crate) fn viewport(self) -> Viewport {
        let [tx, ty, scale, surface_w, surface_h, dpr] = self.0;
        Viewport {
            tx,
            ty,
            scale,
            dpr,
            surface_w,
            surface_h,
        }
    }

    /// Every value within the range the two poses span: moving here from
    /// `from` brings the camera no farther from `to` on any axis.
    #[cfg(all(not(feature = "blood"), feature = "metal", target_os = "macos"))]
    pub(crate) fn lies_between(self, from: Self, to: Self) -> bool {
        self.0
            .iter()
            .zip(from.0.iter().zip(to.0))
            .all(|(&value, (&from, to))| from.min(to) <= value && value <= from.max(to))
    }

    #[cfg(all(target_os = "macos", not(feature = "blood")))]
    pub(super) fn same_surface(self, other: Self) -> bool {
        self.0[3..] == other.0[3..]
    }

    /// An overview can also be reused in its original pose. Reprojection
    /// otherwise rejects a different backing size or DPR.
    #[cfg(desktop_zoom_preview)]
    pub(crate) fn projection(&self, destination: Self) -> Option<[f32; 3]> {
        #[cfg(feature = "blood")]
        {
            destination.transform_from(*self, true, true)
        }
        #[cfg(not(feature = "blood"))]
        if destination == *self {
            Some([1., 0., 0.])
        } else {
            destination.projection_from(*self)
        }
    }

    /// Map a destination device pixel back into the last prepared frame.
    /// The backing size and DPR belong to its resize generation.
    #[cfg(all(not(feature = "blood"), any(test, desktop_zoom_preview)))]
    pub(crate) fn projection_from(self, source: Self) -> Option<[f32; 3]> {
        let [tx, ty, zoom, width, height, dpr] = self.0;
        let [source_tx, source_ty, source_zoom, source_width, source_height, source_dpr] = source.0;
        if self == source || (width, height, dpr) != (source_width, source_height, source_dpr) {
            return None;
        }
        let source_factor = source_zoom * source_dpr;
        let projection = [
            source_factor / (zoom * dpr),
            (source_tx - tx) * source_factor,
            (source_ty - ty) * source_factor,
        ];
        projection
            .iter()
            .all(|v| v.is_finite())
            .then_some(projection)
    }

    #[cfg(all(test, feature = "blood"))]
    pub(crate) fn projection_from(self, source: Self) -> Option<[f32; 3]> {
        self.transform_from(source, false, true)
    }

    #[cfg(feature = "blood")]
    pub(crate) fn transform_from(
        self,
        source: Self,
        identity: bool,
        zoom: bool,
    ) -> Option<[f32; 3]> {
        let mut out = [0.; 3];
        let valid = crate::blood::checked(|| unsafe {
            crystal_metal_camera_projection(&source, &self, identity, zoom, &mut out)
        });
        valid.then_some(out)
    }

    #[cfg(feature = "blood")]
    pub(crate) fn moved_overlay(self, transform: [f32; 3]) -> Self {
        let mut out = self;
        crate::blood::checked(|| unsafe {
            crystal_metal_overlay_view(&self, &transform, &mut out)
        });
        out
    }
}

#[derive(Default)]
pub struct CameraPresentation {
    state: Mutex<CameraInput>,
    presenter: OnceLock<std::thread::Thread>,
    /// Has the render loop paint the scene again.
    #[cfg(all(feature = "metal", target_os = "macos"))]
    scene_request: OnceLock<Box<dyn Fn() + Send + Sync>>,
}

pub type CameraActivation = (u64, u64);
pub(crate) type SnapshotScope = (CameraActivation, u64);

/// A native suffix after an AppKit receipt is ahead of the exact editor
/// frame for that receipt. The revision distinguishes multiple such samples.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
#[repr(C)]
pub(crate) struct CameraOrder {
    pub(crate) intent: u64,
    pub(crate) native_tail: bool,
}

impl CameraOrder {
    pub(crate) fn exact(intent: u64) -> Self {
        Self {
            intent,
            native_tail: false,
        }
    }
}

#[derive(Default)]
struct CameraInput {
    activation: Option<CameraActivation>,
    scene_scope: SceneScope,
    intent: u64,
    revision: u64,
    pose: Option<(CameraPose, CameraOrder)>,
    #[cfg(target_os = "macos")]
    gesture: CameraGesture,
    #[cfg(target_os = "macos")]
    cancelled_anchor: Option<CameraPose>,
}

#[derive(Default)]
struct SceneScope {
    epoch: u64,
    replacements_pending: usize,
    rejected: bool,
    input_generation: u32,
}

impl CameraInput {
    fn snapshot_scope(&self) -> Option<SnapshotScope> {
        if self.scene_scope.replacements_pending > 0 || self.scene_scope.rejected {
            return None;
        }
        Some((self.activation?, self.scene_scope.epoch))
    }

    fn clear_pose(&mut self) {
        #[cfg(target_os = "macos")]
        {
            self.gesture = CameraGesture::default();
            self.cancelled_anchor = None;
        }
        self.pose = None;
    }

    fn accepts_input(&self, activation: CameraActivation, generation: u32) -> bool {
        generation == self.scene_scope.input_generation
            && self
                .snapshot_scope()
                .is_some_and(|(owner, _)| owner == activation)
    }

    fn publish(&mut self, pose: CameraPose, order: CameraOrder) -> bool {
        #[cfg(target_os = "macos")]
        {
            self.cancelled_anchor = None;
        }
        if self.pose == Some((pose, order)) {
            return false;
        }
        self.revision += 1;
        self.pose = Some((pose, order));
        true
    }
}

impl CameraPresentation {
    pub(crate) fn activate(&self, activation: Option<CameraActivation>) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        *state = CameraInput {
            activation,
            scene_scope: std::mem::take(&mut state.scene_scope),
            ..CameraInput::default()
        };
        self.wake();
    }

    pub(crate) fn begin_scene_replacement(&self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.scene_scope.replacements_pending += 1;
        state.scene_scope.epoch += 1;
        state.clear_pose();
        self.wake();
    }

    pub(crate) fn finish_scene_replacement(&self, accepted: bool, generation: u32) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.scene_scope.replacements_pending -= 1;
        state.scene_scope.epoch += 1;
        state.scene_scope.rejected = !accepted;
        state.scene_scope.input_generation = generation;
        self.wake();
    }

    pub(crate) fn offer(
        &self,
        activation: CameraActivation,
        intent: u64,
        generation: u32,
        values: [f32; 6],
    ) {
        let Some(pose) = CameraPose::new(values) else {
            return;
        };
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.accepts_input(activation, generation) && intent > state.intent {
            #[cfg(target_os = "macos")]
            if state.gesture.is_projecting() {
                return;
            }
            state.intent = intent;
            if state.publish(pose, CameraOrder::exact(intent)) {
                self.wake();
            }
        }
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn acknowledge_gesture(
        &self,
        activation: CameraActivation,
        generation: u32,
        intent: u64,
        through: f64,
        values: [f32; 6],
    ) -> bool {
        let Some(exact) = CameraPose::new(values) else {
            return false;
        };
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !state.accepts_input(activation, generation) || intent <= state.intent {
            return false;
        }
        let Some(pose) = state.gesture.acknowledge(through, exact) else {
            return false;
        };
        state.intent = intent;
        let native_tail = state.gesture.is_projecting();
        if state.publish(
            pose,
            CameraOrder {
                intent,
                native_tail,
            },
        ) {
            self.wake();
        }
        true
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn offer_gesture_motion(
        &self,
        activation: CameraActivation,
        generation: u32,
        at: f64,
        motion: CameraMotion,
    ) -> bool {
        self.offer_gesture_sample(activation, generation, |gesture| gesture.push(at, motion))
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn offer_gesture_zoom(
        &self,
        activation: CameraActivation,
        generation: u32,
        at: f64,
        anchor: [f32; 2],
        factor: f32,
    ) -> bool {
        self.offer_gesture_sample(activation, generation, |gesture| {
            gesture.push_zoom(at, anchor, factor)
        })
    }

    #[cfg(target_os = "macos")]
    fn offer_gesture_sample(
        &self,
        activation: CameraActivation,
        generation: u32,
        push: impl FnOnce(&mut CameraGesture) -> Option<CameraPose>,
    ) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !state.accepts_input(activation, generation) {
            return false;
        }
        let Some(pose) = push(&mut state.gesture) else {
            return false;
        };
        let order = CameraOrder {
            intent: state.intent,
            native_tail: state.gesture.is_projecting(),
        };
        if state.publish(pose, order) {
            self.wake();
        }
        true
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn cancel_gesture(&self, activation: CameraActivation, generation: u32) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.accepts_input(activation, generation) {
            // Acknowledging a return to the same viewport can empty the tail
            // without a viewport record. The presenter may still show the
            // prior tail, so keep the anchor of the published pose eligible.
            let anchor = state
                .pose
                .and_then(|(pose, _)| state.gesture.exact_anchor_for(pose))
                .or(state.cancelled_anchor);
            state.clear_pose();
            state.cancelled_anchor = anchor;
            state.revision += 1;
            self.wake();
        }
    }

    #[cfg(any(test, all(feature = "metal", target_os = "macos")))]
    pub(crate) fn latest(
        &self,
    ) -> Option<(SnapshotScope, u64, CameraPose, CameraOrder, Option<f64>)> {
        let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        #[cfg(target_os = "macos")]
        let cancelled = state
            .cancelled_anchor
            .map(|pose| (pose, CameraOrder::exact(state.intent)));
        #[cfg(not(target_os = "macos"))]
        let cancelled = None;
        let (pose, order) = state.pose.or(cancelled)?;
        #[cfg(target_os = "macos")]
        let frontier_ms = state.gesture.projection_frontier_ms();
        #[cfg(not(target_os = "macos"))]
        let frontier_ms = None;
        Some((
            state.snapshot_scope()?,
            state.revision,
            pose,
            order,
            frontier_ms,
        ))
    }

    #[cfg(test)]
    fn projection_for(
        &self,
        scope: SnapshotScope,
        source: CameraPose,
    ) -> Option<(u64, CameraPose, [f32; 3])> {
        let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.snapshot_scope()? != scope {
            return None;
        }
        let (pose, _) = state.pose?;
        Some((state.revision, pose, pose.projection_from(source)?))
    }

    #[cfg(test)]
    fn snapshot_scope(&self) -> Option<SnapshotScope> {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .snapshot_scope()
    }

    #[cfg(any(test, all(feature = "metal", target_os = "macos")))]
    pub(crate) fn ready_output_scope(&self) -> Option<(Option<CameraActivation>, u64)> {
        let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        (state.scene_scope.replacements_pending == 0)
            .then_some((state.activation, state.scene_scope.epoch))
    }

    #[cfg(all(feature = "metal", target_os = "macos"))]
    pub(crate) fn attach_presenter(&self) {
        let _ = self.presenter.set(std::thread::current());
    }

    pub(crate) fn wake(&self) {
        if let Some(thread) = self.presenter.get() {
            thread.unpark();
        }
    }

    /// How the presenter has the scene painted again.
    #[cfg(all(feature = "metal", target_os = "macos"))]
    pub(crate) fn on_scene_request(&self, request: impl Fn() + Send + Sync + 'static) {
        let _ = self.scene_request.set(Box::new(request));
    }

    #[cfg(all(feature = "metal", target_os = "macos"))]
    pub(crate) fn request_scene(&self) {
        if let Some(request) = self.scene_request.get() {
            request();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn combines_pan_and_zoom_in_device_coordinates() {
        let source = CameraPose::new([20., 10., 0.5, 800., 600., 2.]).unwrap();
        let next = CameraPose::new([-30., 5., 1., 800., 600., 2.]).unwrap();
        assert_eq!(next.projection_from(source), Some([0.5, 50., 5.]));
        assert_eq!(source.projection_from(next), Some([2., -100., -10.]));
    }

    #[test]
    fn out_of_order_or_invalid_inputs_do_not_replace_the_latest_pose() {
        let input = CameraPresentation::default();
        let pose = [0., 0., 1., 800., 600., 2.];
        input.activate(Some((1, 21)));
        input.offer((1, 21), 3, 0, pose);
        input.offer((1, 21), 2, 0, [100., 0., 1., 800., 600., 2.]);
        input.offer((1, 21), 4, 0, [0., 0., 0., 800., 600., 2.]);
        assert_eq!(
            input.latest(),
            Some((
                ((1, 21), 0),
                1,
                CameraPose(pose),
                CameraOrder::exact(3),
                None
            ))
        );
        input.activate(Some((1, 22)));
        input.offer((1, 21), 5, 0, pose);
        assert_eq!(input.latest(), None);
    }

    #[test]
    fn identity_and_resize_remain_on_the_exact_presentation_path() {
        let pose = CameraPose::new([0., 0., 1., 800., 600., 2.]).unwrap();
        let resize = CameraPose::new([5., 0., 1., 900., 600., 2.]).unwrap();
        assert_eq!(pose.projection_from(pose), None);
        assert_eq!(pose.projection_from(resize), None);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn out_of_order_intents_cannot_rebase_a_newer_native_tail() {
        let owner = (1, 21);
        let input = CameraPresentation::default();
        let pose = [0., 0., 1., 800., 600., 2.];
        input.activate(Some(owner));
        assert!(input.acknowledge_gesture(owner, 0, 7, 100., pose));
        assert!(input.offer_gesture_motion(owner, 0, 110., CameraMotion { delta: [5., 0.] }));
        assert!(!input.acknowledge_gesture(owner, 0, 6, 105., [30., 0., 1., 800., 600., 2.]));
        let (_, _, projected, order, frontier) = input.latest().unwrap();
        assert_eq!(projected.values()[0], 5.);
        assert_eq!(
            order,
            CameraOrder {
                intent: 7,
                native_tail: true
            }
        );
        assert_eq!(frontier, Some(110.));

        assert!(input.acknowledge_gesture(owner, 0, 8, 110., [5., 0., 1., 800., 600., 2.]));
        let (_, _, exact, order, frontier) = input.latest().unwrap();
        assert_eq!(exact, projected);
        assert_eq!(order, CameraOrder::exact(8));
        assert_eq!(frontier, None);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn repeated_cancellation_keeps_the_exact_anchor_for_a_projected_tail() {
        let owner = (1, 21);
        let input = CameraPresentation::default();
        let pose = [0., 0., 1., 800., 600., 2.];
        input.activate(Some(owner));
        assert!(input.acknowledge_gesture(owner, 0, 5, 100., pose));
        assert!(input.offer_gesture_motion(owner, 0, 110., CameraMotion { delta: [5., 0.] }));
        input.cancel_gesture(owner, 0);
        input.cancel_gesture(owner, 0);
        let (_, _, exact, order, frontier) = input.latest().unwrap();
        assert_eq!(exact, CameraPose(pose));
        assert_eq!(order, CameraOrder::exact(5));
        assert_eq!(frontier, None);
        assert!(!input.offer_gesture_motion(owner, 0, 120., CameraMotion { delta: [5., 0.] }));
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn drawable_wait_can_replace_or_cancel_the_requested_projection() {
        let owner = (1, 21);
        let input = CameraPresentation::default();
        let source = CameraPose::new([0., 0., 1., 800., 600., 2.]).unwrap();
        input.activate(Some(owner));
        let scope = input.snapshot_scope().unwrap();
        input.offer(owner, 1, 0, [5., 0., 1., 800., 600., 2.]);
        assert_eq!(
            input
                .projection_for(scope, source)
                .map(|(revision, _, projection)| (revision, projection)),
            Some((1, [1., -10., 0.]))
        );
        input.offer(owner, 2, 0, [10., 0., 1., 800., 600., 2.]);
        assert_eq!(
            input
                .projection_for(scope, source)
                .map(|(revision, _, projection)| (revision, projection)),
            Some((2, [1., -20., 0.]))
        );
        input.cancel_gesture(owner, 0);
        assert_eq!(input.projection_for(scope, source), None);
        input.offer(owner, 3, 0, [10., 0., 1., 900., 600., 2.]);
        assert_eq!(input.projection_for(scope, source), None);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn cancellation_does_not_restore_an_anchor_superseded_by_a_viewport_offer() {
        let owner = (1, 21);
        let input = CameraPresentation::default();
        input.activate(Some(owner));
        assert!(input.acknowledge_gesture(owner, 0, 5, 100., [0., 0., 1., 800., 600., 2.]));
        assert!(input.offer_gesture_motion(owner, 0, 110., CameraMotion { delta: [5., 0.] }));
        assert!(input.offer_gesture_motion(owner, 0, 120., CameraMotion { delta: [-5., 0.] }));
        input.offer(owner, 6, 0, [40., 0., 1., 800., 600., 2.]);
        assert_eq!(input.latest().unwrap().2.values()[0], 40.);
        input.cancel_gesture(owner, 0);
        assert!(input.latest().is_none());
    }

    #[test]
    fn replacing_scene_with_same_output_never_projects_previous_scene() {
        let owner = (1, 21);
        let input = CameraPresentation::default();
        let source = CameraPose::new([0., 0., 1., 800., 600., 2.]).unwrap();
        input.activate(Some(owner));
        let old_scope = input.snapshot_scope().unwrap();
        input.begin_scene_replacement();
        assert_eq!(input.ready_output_scope(), None);
        input.begin_scene_replacement();
        input.finish_scene_replacement(true, 1);
        input.offer(owner, 1, 1, [10., 0., 1., 800., 600., 2.]);
        assert_eq!(input.snapshot_scope(), None);
        assert_eq!(input.projection_for(old_scope, source), None);
        input.finish_scene_replacement(false, 2);
        let output = input.ready_output_scope().unwrap();
        assert_eq!(output.0, Some(old_scope.0));
        assert!(output.1 > old_scope.1);
        assert_eq!(input.snapshot_scope(), None);
        input.begin_scene_replacement();
        input.finish_scene_replacement(true, 3);
        input.offer(owner, 2, 2, [10., 0., 1., 800., 600., 2.]);
        assert_eq!(input.latest(), None);
        #[cfg(target_os = "macos")]
        assert!(!input.acknowledge_gesture(owner, 2, 3, 31., [10., 0., 1., 800., 600., 2.]));
        input.offer(owner, 3, 3, [10., 0., 1., 800., 600., 2.]);
        assert_eq!(input.projection_for(old_scope, source), None);
        assert!(input
            .projection_for(input.snapshot_scope().unwrap(), source)
            .is_some());
    }
}
