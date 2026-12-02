//! Latest camera input for the native presenter. The ordered frame stream
//! still owns the scene and renderer state. This mailbox carries only a
//! complete camera, so a busy renderer cannot delay its replacement.

use std::sync::{Mutex, OnceLock};

use crate::render::Viewport;

#[cfg(target_os = "macos")]
use super::camera_gesture::{CameraGesture, CameraMotion};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct CameraPose([f32; 6]);

impl CameraPose {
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

    #[cfg(target_os = "macos")]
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

    #[cfg(target_os = "macos")]
    pub(super) fn same_surface(self, other: Self) -> bool {
        self.0[3..] == other.0[3..]
    }

    /// Map a destination device pixel back into the last prepared frame.
    /// The backing size and DPR belong to its resize generation.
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
}

#[derive(Default)]
pub struct CameraPresentation {
    state: Mutex<CameraInput>,
    presenter: OnceLock<std::thread::Thread>,
}

pub type CameraActivation = (u64, u64);
pub(crate) type SnapshotScope = (CameraActivation, u64);

#[derive(Default)]
struct CameraInput {
    activation: Option<CameraActivation>,
    scene_scope: SceneScope,
    sequence: u32,
    revision: u64,
    pose: Option<CameraPose>,
    #[cfg(target_os = "macos")]
    gesture: CameraGesture,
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
        }
        self.pose = None;
    }

    fn accepts_input(&self, activation: CameraActivation, generation: u32) -> bool {
        generation == self.scene_scope.input_generation
            && self.snapshot_scope().is_some_and(|(owner, _)| owner == activation)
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
        sequence: u32,
        generation: u32,
        values: [f32; 6],
    ) {
        let Some(pose) = CameraPose::new(values) else {
            return;
        };
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.accepts_input(activation, generation) && sequence > state.sequence {
            state.sequence = sequence;
            #[cfg(target_os = "macos")]
            if state.gesture.is_projecting() {
                return;
            }
            state.revision += 1;
            state.pose = Some(pose);
            self.wake();
        }
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn acknowledge_gesture(
        &self,
        activation: CameraActivation,
        generation: u32,
        through: f64,
        values: [f32; 6],
    ) -> bool {
        let Some(exact) = CameraPose::new(values) else {
            return false;
        };
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !state.accepts_input(activation, generation) {
            return false;
        }
        let Some(pose) = state.gesture.acknowledge(through, exact) else {
            return false;
        };
        if state.pose != Some(pose) {
            state.revision += 1;
            state.pose = Some(pose);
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
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !state.accepts_input(activation, generation) {
            return false;
        }
        let Some(pose) = state.gesture.push(at, motion) else {
            return false;
        };
        state.revision += 1;
        state.pose = Some(pose);
        self.wake();
        true
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn cancel_gesture(&self, activation: CameraActivation, generation: u32) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.accepts_input(activation, generation) {
            state.clear_pose();
            self.wake();
        }
    }

    pub(crate) fn latest(&self) -> Option<(SnapshotScope, u64, CameraPose)> {
        let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        Some((state.snapshot_scope()?, state.revision, state.pose?))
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
        let pose = state.pose?;
        Some((state.revision, pose, pose.projection_from(source)?))
    }

    pub(crate) fn snapshot_scope(&self) -> Option<SnapshotScope> {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).snapshot_scope()
    }

    pub(crate) fn activation(&self) -> Option<CameraActivation> {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .activation
    }

    pub(crate) fn attach_presenter(&self) {
        let _ = self.presenter.set(std::thread::current());
    }

    pub(crate) fn wake(&self) {
        if let Some(thread) = self.presenter.get() {
            thread.unpark();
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
        assert_eq!(input.latest(), Some((((1, 21), 0), 1, CameraPose(pose))));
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
    fn drawable_wait_can_replace_or_cancel_the_requested_projection() {
        let owner = (1, 21);
        let input = CameraPresentation::default();
        let source = CameraPose::new([0., 0., 1., 800., 600., 2.]).unwrap();
        input.activate(Some(owner));
        let scope = input.snapshot_scope().unwrap();
        input.offer(owner, 1, 0, [5., 0., 1., 800., 600., 2.]);
        assert_eq!(
            input.projection_for(scope, source).map(|(revision, _, projection)| (revision, projection)),
            Some((1, [1., -10., 0.]))
        );
        input.offer(owner, 2, 0, [10., 0., 1., 800., 600., 2.]);
        assert_eq!(
            input.projection_for(scope, source).map(|(revision, _, projection)| (revision, projection)),
            Some((2, [1., -20., 0.]))
        );
        input.cancel_gesture(owner, 0);
        assert_eq!(input.projection_for(scope, source), None);
        input.offer(owner, 3, 0, [10., 0., 1., 900., 600., 2.]);
        assert_eq!(input.projection_for(scope, source), None);
    }

    #[test]
    fn replacing_scene_with_same_output_never_projects_previous_scene() {
        let owner = (1, 21);
        let input = CameraPresentation::default();
        let source = CameraPose::new([0., 0., 1., 800., 600., 2.]).unwrap();
        input.activate(Some(owner));
        let old_scope = input.snapshot_scope().unwrap();
        input.begin_scene_replacement();
        input.begin_scene_replacement();
        input.finish_scene_replacement(true, 1);
        input.offer(owner, 1, 1, [10., 0., 1., 800., 600., 2.]);
        assert_eq!(input.snapshot_scope(), None);
        assert_eq!(input.projection_for(old_scope, source), None);
        input.finish_scene_replacement(false, 2);
        assert_eq!(input.snapshot_scope(), None);
        input.begin_scene_replacement();
        input.finish_scene_replacement(true, 3);
        input.offer(owner, 2, 2, [10., 0., 1., 800., 600., 2.]);
        assert_eq!(input.latest(), None);
        #[cfg(target_os = "macos")]
        assert!(!input.acknowledge_gesture(owner, 2, 31., [10., 0., 1., 800., 600., 2.]));
        input.offer(owner, 3, 3, [10., 0., 1., 800., 600., 2.]);
        assert_eq!(input.projection_for(old_scope, source), None);
        assert!(input.projection_for(input.snapshot_scope().unwrap(), source).is_some());
    }
}
