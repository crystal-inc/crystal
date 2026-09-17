use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Arc;
use std::time::Duration;

use skia_safe::gpu::DirectContext;

use crate::export::pdf::{PdfExportError, PdfExportFailure};
use crate::render::{Clock, FrameType, InstantClock, RenderState};

use super::export_replies::ExportReplies;
use super::frame_commit;
use super::frame_target::FrameTarget;
use super::host::{
    control_state, RegistrationAckHook, RenderDrivePolicy, RenderHostControl, RenderSettleError,
    RenderSettleEvidence, RenderSettleStatus, ResizeFn,
};
use super::messages::{Msg, PdfExportOutcome};
use super::presentation::PresentationTracker;

const DRAWABLE_RETRY_INTERVAL: Duration = Duration::from_millis(16);
const EXPORT_STEP_BUDGET_MS: f64 = 4.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReceiveStrategy {
    Block,
    Poll,
    Retry,
}

pub(crate) fn receive_strategy(
    dirty: bool,
    pending_export: bool,
    has_background: bool,
    retry_after_missing_drawable: bool,
) -> ReceiveStrategy {
    if !pending_export && (!has_background || !dirty) {
        ReceiveStrategy::Block
    } else if retry_after_missing_drawable && !pending_export {
        ReceiveStrategy::Retry
    } else {
        ReceiveStrategy::Poll
    }
}

pub(crate) struct RunThreadOptions {
    pub budget_ms: f64,
    pub render_drive: RenderDrivePolicy,
    pub registration_ack: RegistrationAckHook,
}

pub(crate) fn run_thread(
    mut state: RenderState,
    mut ctx: DirectContext,
    mut target: Box<dyn FrameTarget>,
    mut resize: ResizeFn,
    options: RunThreadOptions,
    rx: Receiver<Msg>,
    control: Arc<RenderHostControl>,
) {
    let RunThreadOptions { budget_ms, render_drive, registration_ack } = options;
    let clock = InstantClock::new();
    let mut dirty = false;
    let mut retry_after_missing_drawable = false;
    let mut export_replies = ExportReplies::new();
    let mut presentation = PresentationTracker::new();

    loop {
        let next = match receive_strategy(
            dirty && render_drive == RenderDrivePolicy::Autonomous,
            export_replies.has_pending(),
            state.has_background(),
            retry_after_missing_drawable,
        ) {
            ReceiveStrategy::Poll => match rx.try_recv() {
                Ok(message) => Some(message),
                Err(mpsc::TryRecvError::Empty) => None,
                Err(mpsc::TryRecvError::Disconnected) => break,
            },
            ReceiveStrategy::Retry => match rx.recv_timeout(DRAWABLE_RETRY_INTERVAL) {
                Ok(message) => Some(message),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            },
            ReceiveStrategy::Block => match rx.recv() {
                Ok(message) => Some(message),
                Err(_) => break,
            },
        };

        match next {
            Some(Msg::Shutdown) => break,
            Some(Msg::ReadPresentationState { reply }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                let snapshot = presentation.snapshot();
                // A drawable/command buffer may have been unavailable at the
                // previous attempt. Re-arm painting; the read is never itself proof.
                if state.has_background()
                    && snapshot.scene_generation > 0
                    && snapshot.presented_scene_generation != Some(snapshot.scene_generation)
                {
                    dirty = true;
                }
                let _ = reply.send(snapshot);
            }
            Some(Msg::WaitUntilFull {
                max_frames,
                max_wall_time_ms,
                reply,
            }) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(reply);
                    continue;
                };
                let result = wait_explicit_until_full(
                    &mut *target,
                    &mut ctx,
                    &mut state,
                    &mut dirty,
                    budget_ms,
                    max_frames,
                    max_wall_time_ms,
                    &clock,
                    &control,
                    render_drive,
                );
                let _ = reply.send(result);
            }
            Some(message) => {
                let Some(_work) = RenderWorkGuard::try_start(&control) else {
                    drop(message);
                    continue;
                };
                let message = if state.has_background() {
                    message
                } else {
                    let Some(message) = reply_empty_to_unready_readback(message) else {
                        continue;
                    };
                    message
                };
                if render_drive == RenderDrivePolicy::Autonomous
                    && message.is_readback()
                    && dirty
                    && state.has_background()
                    && render_until_full_observed(
                        &mut *target,
                        &mut ctx,
                        &mut state,
                        budget_ms,
                        &clock,
                        Some(&presentation),
                    )
                {
                    dirty = false;
                }
                if handle(
                    message,
                    &mut state,
                    &mut resize,
                    &mut export_replies,
                    registration_ack.as_deref(),
                ) {
                    presentation.advance();
                    dirty = true;
                }
                export_replies.publish_ready(&mut state);
            }
            None => {
                if dirty && render_drive == RenderDrivePolicy::Autonomous {
                    debug_assert!(state.has_background());
                    if target.begin_frame(&mut ctx, &mut state) {
                        retry_after_missing_drawable = false;
                        if state.render(budget_ms, &clock) == FrameType::Full {
                            dirty = false;
                            target.end_frame_observed(&mut ctx, presentation.completion());
                        } else {
                            target.end_frame(&mut ctx);
                        }
                    } else {
                        retry_after_missing_drawable = true;
                    }
                }
                if export_replies.has_pending() {
                    state.export_step(EXPORT_STEP_BUDGET_MS, &clock);
                    export_replies.publish_ready(&mut state);
                }
            }
        }
    }

    // Dropping pending senders resolves every outstanding ticket as HostDead.
    drop(export_replies);
    drop(state);
    drop(target);
    drop(ctx);
}

pub(crate) fn reply_empty_to_unready_readback(message: Msg) -> Option<Msg> {
    match message {
        Msg::SavedLayerCount { reply } => {
            let _ = reply.send(0);
        }
        Msg::ReadFrameMetrics { reply } => {
            let _ = reply.send(Vec::new());
        }
        Msg::CaretRectFor { reply, .. } => {
            let _ = reply.send([0.0; 3]);
        }
        Msg::SelectionRectsFor { reply, .. }
        | Msg::TextLayoutSnapshot { reply, .. }
        | Msg::SamplePixels { reply, .. } => {
            let _ = reply.send(Vec::new());
        }
        Msg::ExportNodePdf { reply, .. } => {
            let _ = reply.send(PdfExportOutcome::Failed(PdfExportFailure::from(
                PdfExportError::Serialization,
            )));
        }
        Msg::PmPosAtPoint { reply, .. } => {
            let _ = reply.send(0);
        }
        Msg::TextExtents { reply, .. } => {
            let _ = reply.send([0.0; 2]);
        }
        Msg::MeasureLabel { reply, .. } => {
            let _ = reply.send(0.0);
        }
        other => return Some(other),
    }
    None
}

#[cfg(test)]
pub(crate) fn render_until_full(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    budget_ms: f64,
    clock: &InstantClock,
) -> bool {
    render_until_full_observed(target, ctx, state, budget_ms, clock, None)
}

fn render_until_full_observed(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    budget_ms: f64,
    clock: &InstantClock,
    presentation: Option<&PresentationTracker>,
) -> bool {
    loop {
        if !target.begin_frame(ctx, state) {
            return false;
        }
        let frame_type = state.render(budget_ms, clock);
        if frame_type == FrameType::Full {
            if let Some(presentation) = presentation {
                target.end_frame_observed(ctx, presentation.completion());
            } else {
                target.end_frame(ctx);
            }
            return true;
        }
        target.end_frame(ctx);
    }
}

fn handle(
    message: Msg,
    state: &mut RenderState,
    resize: &mut ResizeFn,
    export_replies: &mut ExportReplies,
    registration_ack: Option<&(dyn Fn() + Send + Sync)>,
) -> bool {
    match message {
        Msg::ReadPresentationState { .. } => unreachable!("loop-owned presentation observation"),
        Msg::FrameCommit { buf, reply } => {
            let _ = reply.send(frame_commit::apply_frame(state, &buf));
            true
        }
        Msg::ApplyDeltas { buf, reply } => {
            if buf.is_empty() {
                let _ = reply.send(0);
                return false;
            }
            let _ = reply.send(state.apply_deltas(&buf));
            true
        }
        Msg::RegisterAsset { id, bytes, reply } => {
            if bytes.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_asset(id, bytes);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::RegisterAssetRgba {
            id,
            rgba,
            width,
            height,
            reply,
        } => {
            if rgba.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_asset_rgba(id, rgba, width, height);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::UnregisterAsset { id } => {
            state.unregister_asset(id);
            true
        }
        Msg::RegisterFont {
            family_id,
            face_id,
            bytes,
            weight,
            style,
            flags,
            reply,
        } => {
            if bytes.is_empty() {
                let _ = reply.send(());
                return false;
            }
            state.register_font(family_id, face_id, &bytes, weight, style, flags);
            if let Some(ack) = registration_ack {
                ack();
            }
            let _ = reply.send(());
            true
        }
        Msg::SetViewport {
            x,
            y,
            scale,
            width,
            height,
            dpr,
        } => {
            state.set_viewport(x, y, scale, width, height, dpr);
            true
        }
        Msg::ResizeSurface {
            width,
            height,
            reply,
        } => {
            let ok = state.resize_screen(width as f32, height as f32, |ctx| {
                resize(ctx, width, height)
            });
            let _ = reply.send(if ok { 0 } else { 3 });
            true
        }
        Msg::SetFastMode { on } => {
            state.set_fast_mode(on);
            true
        }
        Msg::ClearFastMode => {
            state.clear_fast_mode();
            true
        }
        Msg::SetDebugTiles { on } => {
            state.set_debug_tiles(on);
            true
        }
        Msg::SetPhantomCheck { on } => {
            state.set_phantom_check(on);
            true
        }
        Msg::SetBackground {
            bg_color,
            dot_color,
            pattern,
        } => {
            state.set_background(bg_color, dot_color, pattern as u8);
            true
        }
        Msg::SetChrome { buf } => {
            state.set_chrome(&buf);
            true
        }
        Msg::SetModifier { id, tx, ty } => {
            state.set_modifier(id, tx, ty);
            true
        }
        Msg::SetModifierBox {
            id,
            x,
            y,
            w,
            h,
            rotation,
            skew,
            flip_horizontal,
        } => {
            state.set_modifier_box(id, x, y, w, h, rotation, skew, flip_horizontal);
            true
        }
        Msg::SetModifierCorner { id, radii } => {
            state.set_modifier_corner(id, radii);
            true
        }
        Msg::CleanModifiers => {
            state.clean_modifiers();
            true
        }
        Msg::SavedLayerCount { reply } => {
            let _ = reply.send(crate::render::paint::save_layer_count());
            false
        }
        Msg::ReadFrameMetrics { reply } => {
            let metrics = crate::metrics::frame_metrics();
            let vram = state.vram_report();
            let mut buf = [0u8; crate::render::engine::FRAME_METRICS_BYTES];
            crate::render::engine::pack_frame_metrics(&metrics, &vram, &mut buf);
            let _ = reply.send(buf.to_vec());
            false
        }
        Msg::CaretRectFor { id, pm_pos, reply } => {
            let _ = reply.send(state.caret_rect_for(id, pm_pos));
            false
        }
        Msg::SelectionRectsFor {
            id,
            from,
            to,
            reply,
        } => {
            let _ = reply.send(state.selection_rects_for(id, from, to));
            false
        }
        Msg::PmPosAtPoint { id, x, y, reply } => {
            let _ = reply.send(state.pm_pos_at_point(id, x, y));
            false
        }
        Msg::TextLayoutSnapshot { id, reply } => {
            let _ = reply.send(state.text_layout_snapshot(id));
            false
        }
        Msg::TextExtents { id, reply } => {
            let _ = reply.send(state.text_extents(id));
            false
        }
        Msg::SamplePixels { x, y, w, h, reply } => {
            let _ = reply.send(state.sample_pixels(x, y, w, h));
            false
        }
        Msg::MeasureLabel {
            text,
            font_size,
            reply,
        } => {
            let _ = reply.send(state.measure_label(&text, font_size));
            false
        }
        Msg::NodeExportGeometry {
            id,
            scale,
            contents_only,
            reply,
        } => {
            let _ = reply.send(
                state
                    .node_export_geometry(id, scale, contents_only)
                    .map(|(left, top, width, height)| [left, top, width, height]),
            );
            false
        }
        Msg::ExportNode {
            request,
            accepted,
            outcome,
        } => {
            let id = state.begin_node_export(request);
            export_replies.insert(id, outcome);
            let _ = accepted.send(id);
            false
        }
        Msg::ExportRegion {
            request,
            accepted,
            outcome,
        } => {
            let id = state.begin_region_export(request);
            export_replies.insert(id, outcome);
            let _ = accepted.send(id);
            false
        }
        Msg::ExportCancel { id, reply } => {
            let _ = reply.send(state.cancel_export(id));
            false
        }
        Msg::ExportNodePdf {
            id,
            contents_only,
            reply,
        } => {
            let request = state.begin_node_pdf_export(id, contents_only);
            export_replies.insert_pdf(request, reply);
            false
        }
        Msg::WaitUntilFull { .. } | Msg::Shutdown => false,
    }
}

struct RenderWorkGuard {
    control: Arc<RenderHostControl>,
}

impl RenderWorkGuard {
    fn try_start(control: &Arc<RenderHostControl>) -> Option<Self> {
        let mut state = control_state(control);
        if state.cancel_requested || !state.thread_alive {
            return None;
        }
        state.active_work += 1;
        Some(Self {
            control: Arc::clone(control),
        })
    }
}

impl Drop for RenderWorkGuard {
    fn drop(&mut self) {
        let mut state = control_state(&self.control);
        state.active_work = state.active_work.saturating_sub(1);
        self.control.work_finished.notify_all();
    }
}

#[allow(clippy::too_many_arguments)]
fn wait_explicit_until_full(
    target: &mut dyn FrameTarget,
    ctx: &mut DirectContext,
    state: &mut RenderState,
    dirty: &mut bool,
    frame_budget_ms: f64,
    max_frames: u32,
    max_wall_time_ms: f64,
    clock: &InstantClock,
    control: &RenderHostControl,
    render_drive: RenderDrivePolicy,
) -> Result<RenderSettleEvidence, RenderSettleError> {
    if render_drive != RenderDrivePolicy::Explicit {
        return Err(RenderSettleError::WrongDrivePolicy);
    }
    if max_frames == 0
        || max_frames > 240
        || !max_wall_time_ms.is_finite()
        || max_wall_time_ms <= 0.0
        || max_wall_time_ms > 30_000.0
    {
        return Err(RenderSettleError::InvalidBudget);
    }
    if control_state(control).cancel_requested {
        return Err(RenderSettleError::Cancelled);
    }
    if !state.has_background() {
        return Err(RenderSettleError::BackgroundUnready);
    }
    if !*dirty {
        return Ok(RenderSettleEvidence {
            status: RenderSettleStatus::Full,
            frames: 0,
            elapsed_ms: 0.0,
        });
    }

    let started = clock.now_ms();
    let mut frames = 0;
    loop {
        if control_state(control).cancel_requested {
            return Err(RenderSettleError::Cancelled);
        }
        let elapsed_ms = (clock.now_ms() - started).max(0.0);
        if frames >= max_frames || elapsed_ms >= max_wall_time_ms {
            return Ok(RenderSettleEvidence {
                status: RenderSettleStatus::Exhausted,
                frames,
                elapsed_ms: elapsed_ms.min(max_wall_time_ms),
            });
        }
        if !target.begin_frame(ctx, state) {
            return Ok(RenderSettleEvidence {
                status: RenderSettleStatus::Exhausted,
                frames,
                elapsed_ms: elapsed_ms.min(max_wall_time_ms),
            });
        }
        let frame_type = state.render(frame_budget_ms.min(max_wall_time_ms - elapsed_ms), clock);
        target.end_frame(ctx);
        frames += 1;
        let elapsed_ms = (clock.now_ms() - started).max(0.0);
        if frame_type == FrameType::Full {
            *dirty = false;
            return Ok(RenderSettleEvidence {
                status: RenderSettleStatus::Full,
                frames,
                elapsed_ms: elapsed_ms.min(max_wall_time_ms),
            });
        }
    }
}
