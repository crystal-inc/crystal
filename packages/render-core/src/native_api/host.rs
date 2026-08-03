use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Mutex;
use std::thread::JoinHandle;

use skia_safe::gpu::DirectContext;
use skia_safe::Surface;

use crate::render::engine::{
    ExportOutcome, ExportRequestId, NodeExportRequest, RegionExportRequest,
};
use crate::render::Viewport;

use super::frame_target::FrameTarget;
use super::messages::{Msg, Reply};
use super::r#loop::run_thread;

pub type ResizeFn = Box<dyn FnMut(&mut DirectContext, i32, i32) -> Option<Surface>>;

pub struct HostConfig {
    pub viewport: Viewport,
    pub budget: Option<crate::budget::VramBudget>,
    pub frame_budget_ms: f64,
}

pub struct BuiltTarget {
    pub ctx: DirectContext,
    pub screen: Surface,
    pub target: Box<dyn FrameTarget>,
    pub resize: ResizeFn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SpawnError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HostDead;

/// The wait half of an accepted raster export. It owns no host lock and can be
/// moved to a blocking worker while other workers keep sending frame traffic.
pub struct ExportTicket {
    pub id: ExportRequestId,
    outcome: Receiver<ExportOutcome>,
}

impl ExportTicket {
    pub fn wait(self) -> Result<ExportOutcome, HostDead> {
        self.outcome.recv().map_err(|_| HostDead)
    }
}

pub struct RenderHost {
    pub(crate) tx: Sender<Msg>,
    join: Mutex<Option<JoinHandle<()>>>,
    dead: AtomicBool,
}

impl RenderHost {
    pub fn spawn<F>(build: F, config: HostConfig) -> Result<RenderHost, SpawnError>
    where
        F: FnOnce() -> Option<BuiltTarget> + Send + 'static,
    {
        let (tx, rx) = mpsc::channel::<Msg>();
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), SpawnError>>(1);

        let join = std::thread::Builder::new()
            .name("render-core".to_string())
            .spawn(move || {
                let Some(built) = build() else {
                    let _ = ready_tx.send(Err(SpawnError));
                    return;
                };
                let BuiltTarget {
                    ctx,
                    screen,
                    target,
                    resize,
                } = built;
                let state = match config.budget {
                    Some(budget) => crate::render::RenderState::with_budget(
                        ctx.clone(),
                        screen,
                        config.viewport,
                        budget,
                    ),
                    None => crate::render::RenderState::new(ctx.clone(), screen, config.viewport),
                };
                let _ = ready_tx.send(Ok(()));
                run_thread(state, ctx, target, resize, config.frame_budget_ms, rx);
            })
            .map_err(|_| SpawnError)?;

        match ready_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                tx,
                join: Mutex::new(Some(join)),
                dead: AtomicBool::new(false),
            }),
            Ok(Err(error)) => {
                let _ = join.join();
                Err(error)
            }
            Err(_) => {
                let _ = join.join();
                Err(SpawnError)
            }
        }
    }

    fn is_dead(&self) -> bool {
        self.dead.load(Ordering::Acquire)
    }

    fn mark_dead(&self) {
        self.dead.store(true, Ordering::Release);
    }

    fn send(&self, msg: Msg) -> Result<(), HostDead> {
        if self.is_dead() {
            return Err(HostDead);
        }
        self.tx.send(msg).map_err(|_| {
            self.mark_dead();
            HostDead
        })
    }

    fn request<T>(&self, make: impl FnOnce(Reply<T>) -> Msg) -> Result<T, HostDead> {
        if self.is_dead() {
            return Err(HostDead);
        }
        let (reply, response) = mpsc::sync_channel(1);
        self.tx.send(make(reply)).map_err(|_| {
            self.mark_dead();
            HostDead
        })?;
        response.recv().map_err(|_| {
            self.mark_dead();
            HostDead
        })
    }

    fn begin_export(
        &self,
        make: impl FnOnce(Reply<ExportRequestId>, Reply<ExportOutcome>) -> Msg,
    ) -> Result<ExportTicket, HostDead> {
        if self.is_dead() {
            return Err(HostDead);
        }
        let (accepted, acceptance) = mpsc::sync_channel(1);
        let (outcome, result) = mpsc::sync_channel(1);
        self.tx.send(make(accepted, outcome)).map_err(|_| {
            self.mark_dead();
            HostDead
        })?;
        let id = acceptance.recv().map_err(|_| {
            self.mark_dead();
            HostDead
        })?;
        Ok(ExportTicket {
            id,
            outcome: result,
        })
    }

    pub fn apply_deltas(&self, buf: Vec<u8>) -> Result<i32, HostDead> {
        self.request(|reply| Msg::ApplyDeltas { buf, reply })
    }

    pub fn frame_commit(&self, buf: Vec<u8>) -> Result<i32, HostDead> {
        self.request(|reply| Msg::FrameCommit { buf, reply })
    }

    pub fn register_asset(&self, id: u32, bytes: Vec<u8>) -> Result<(), HostDead> {
        self.send(Msg::RegisterAsset { id, bytes })
    }

    pub fn register_asset_rgba(
        &self,
        id: u32,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<(), HostDead> {
        self.send(Msg::RegisterAssetRgba {
            id,
            rgba,
            width,
            height,
        })
    }

    pub fn unregister_asset(&self, id: u32) -> Result<(), HostDead> {
        self.send(Msg::UnregisterAsset { id })
    }

    pub fn register_font(
        &self,
        id: u32,
        bytes: Vec<u8>,
        weight: u32,
        style: u8,
        flags: u8,
    ) -> Result<(), HostDead> {
        self.send(Msg::RegisterFont {
            id,
            bytes,
            weight,
            style,
            flags,
        })
    }

    pub fn set_viewport(
        &self,
        x: f32,
        y: f32,
        scale: f32,
        width: f32,
        height: f32,
        dpr: f32,
    ) -> Result<(), HostDead> {
        self.send(Msg::SetViewport {
            x,
            y,
            scale,
            width,
            height,
            dpr,
        })
    }

    pub fn resize_surface(&self, width: i32, height: i32) -> Result<i32, HostDead> {
        self.request(|reply| Msg::ResizeSurface {
            width,
            height,
            reply,
        })
    }

    pub fn set_fast_mode(&self, on: bool) -> Result<(), HostDead> {
        self.send(Msg::SetFastMode { on })
    }

    pub fn clear_fast_mode(&self) -> Result<(), HostDead> {
        self.send(Msg::ClearFastMode)
    }

    pub fn set_debug_tiles(&self, on: bool) -> Result<(), HostDead> {
        self.send(Msg::SetDebugTiles { on })
    }

    pub fn set_phantom_check(&self, on: bool) -> Result<(), HostDead> {
        self.send(Msg::SetPhantomCheck { on })
    }

    pub fn set_background(
        &self,
        bg_color: u32,
        dot_color: u32,
        pattern: u32,
    ) -> Result<(), HostDead> {
        self.send(Msg::SetBackground {
            bg_color,
            dot_color,
            pattern,
        })
    }

    pub fn set_chrome(&self, buf: Vec<u8>) -> Result<(), HostDead> {
        self.send(Msg::SetChrome { buf })
    }

    pub fn set_modifier(&self, id: u32, tx: f32, ty: f32) -> Result<(), HostDead> {
        self.send(Msg::SetModifier { id, tx, ty })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_modifier_box(
        &self,
        id: u32,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        rotation: f32,
    ) -> Result<(), HostDead> {
        self.send(Msg::SetModifierBox {
            id,
            x,
            y,
            w,
            h,
            rotation,
        })
    }

    pub fn set_modifier_corner(&self, id: u32, radii: [f32; 4]) -> Result<(), HostDead> {
        self.send(Msg::SetModifierCorner { id, radii })
    }

    pub fn clean_modifiers(&self) -> Result<(), HostDead> {
        self.send(Msg::CleanModifiers)
    }

    pub fn saved_layer_count(&self) -> Result<u32, HostDead> {
        self.request(|reply| Msg::SavedLayerCount { reply })
    }

    pub fn read_frame_metrics(&self) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::ReadFrameMetrics { reply })
    }

    pub fn caret_rect_for(&self, id: u32, pm_pos: u32) -> Result<[f32; 3], HostDead> {
        self.request(|reply| Msg::CaretRectFor { id, pm_pos, reply })
    }

    pub fn selection_rects_for(&self, id: u32, from: u32, to: u32) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::SelectionRectsFor {
            id,
            from,
            to,
            reply,
        })
    }

    pub fn pm_pos_at_point(&self, id: u32, x: f32, y: f32) -> Result<u32, HostDead> {
        self.request(|reply| Msg::PmPosAtPoint { id, x, y, reply })
    }

    pub fn text_layout_snapshot(&self, id: u32) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::TextLayoutSnapshot { id, reply })
    }

    pub fn text_extents(&self, id: u32) -> Result<[f32; 2], HostDead> {
        self.request(|reply| Msg::TextExtents { id, reply })
    }

    pub fn sample_pixels(&self, x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::SamplePixels { x, y, w, h, reply })
    }

    pub fn begin_node_export(&self, request: NodeExportRequest) -> Result<ExportTicket, HostDead> {
        self.begin_export(|accepted, outcome| Msg::ExportNode {
            request,
            accepted,
            outcome,
        })
    }

    pub fn begin_region_export(
        &self,
        request: RegionExportRequest,
    ) -> Result<ExportTicket, HostDead> {
        self.begin_export(|accepted, outcome| Msg::ExportRegion {
            request,
            accepted,
            outcome,
        })
    }

    pub fn cancel_export(&self, id: ExportRequestId) -> Result<bool, HostDead> {
        self.request(|reply| Msg::ExportCancel { id, reply })
    }

    pub fn export_node_pdf(&self, id: u32, contents_only: bool) -> Result<Vec<u8>, HostDead> {
        self.request(|reply| Msg::ExportNodePdf {
            id,
            contents_only,
            reply,
        })
    }

    pub fn measure_label(&self, text: &str, font_size: f32) -> Result<f32, HostDead> {
        let text = text.to_string();
        self.request(|reply| Msg::MeasureLabel {
            text,
            font_size,
            reply,
        })
    }

    pub fn is_alive(&self) -> bool {
        if self.is_dead() {
            return false;
        }
        self.join
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .as_ref()
            .is_some_and(|join| !join.is_finished())
    }

    pub fn shutdown(&self) {
        let join = self
            .join
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take();
        if let Some(join) = join {
            let _ = self.tx.send(Msg::Shutdown);
            let _ = join.join();
        }
        self.mark_dead();
    }
}

impl Drop for RenderHost {
    fn drop(&mut self) {
        self.shutdown();
    }
}
