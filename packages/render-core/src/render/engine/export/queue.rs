use std::collections::{HashMap, VecDeque};

use super::request::{AcceptedExport, ExportRequestId};

#[cfg(feature = "blood")]
use crate::export::blood::{queue_position, request_id, QueuePosition};

/// Pixels and framing produced by one retained export job, independent of frame caches.
#[derive(Debug, PartialEq, Eq)]
pub struct RasterExportArtifact {
    pub bytes: Vec<u8>,
    /// Final device framing: world-aligned for nodes/selections, local crop axes for Slices.
    pub node_geometry: Option<[i32; 4]>,
    /// Nodes painted WITHOUT their program effects (their content could not be
    /// baked), in paint order; empty when every effect drew.
    pub effects_omitted: Vec<u32>,
    /// Image nodes painted as a placeholder because their image could not be
    /// prepared within the export's resource budget, in discovery order (one
    /// node per asset); empty when every image drew.
    pub images_omitted: Vec<u32>,
}

impl RasterExportArtifact {
    /// Losses belong to this artifact and use the same report vocabulary as PDF exports.
    pub fn report(&self) -> crate::export::pdf::ExportReport {
        use crate::export::pdf::{Degradation, DegradationCode, ExportReport};
        ExportReport {
            degradations: self
                .effects_omitted
                .iter()
                .map(|&node| Degradation {
                    code: DegradationCode::EffectRasterizationFailed,
                    node,
                })
                .chain(self.images_omitted.iter().map(|&node| Degradation {
                    code: DegradationCode::ImageBudgetRejected,
                    node,
                }))
                .collect(),
        }
    }
}

impl std::ops::Deref for RasterExportArtifact {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        &self.bytes
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ExportOutcome {
    Completed(RasterExportArtifact),
    Rejected,
    Cancelled,
    Failed,
    ResourceLimit,
    ResourceBytes,
    SceneCycle,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExportStatus {
    Unknown,
    Queued,
    Active,
    Completed,
    Rejected,
    Cancelled,
    Failed,
    ResourceLimit,
    ResourceBytes,
    SceneCycle,
}

/// Stable raster-export status vocabulary shared by native and WASM hosts.
///
/// The numeric values are part of the WASM wire protocol. Keep the exhaustive
/// TypeScript twin pinned by `raster_export_status_consistency`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum RasterExportStatus {
    Unknown = 0,
    Queued = 1,
    Active = 2,
    Completed = 3,
    Rejected = 4,
    Cancelled = 5,
    Failed = 6,
    SceneLimit = 7,
    SceneCycle = 8,
    ByteLimit = 9,
}

impl RasterExportStatus {
    pub const fn code(self) -> i32 {
        self as i32
    }

    pub const fn for_outcome(outcome: &ExportOutcome) -> Self {
        match outcome {
            ExportOutcome::Completed(_) => Self::Completed,
            ExportOutcome::Rejected => Self::Rejected,
            ExportOutcome::Cancelled => Self::Cancelled,
            ExportOutcome::Failed => Self::Failed,
            ExportOutcome::ResourceLimit => Self::SceneLimit,
            ExportOutcome::ResourceBytes => Self::ByteLimit,
            ExportOutcome::SceneCycle => Self::SceneCycle,
        }
    }
}

impl From<ExportStatus> for RasterExportStatus {
    fn from(status: ExportStatus) -> Self {
        match status {
            ExportStatus::Unknown => Self::Unknown,
            ExportStatus::Queued => Self::Queued,
            ExportStatus::Active => Self::Active,
            ExportStatus::Completed => Self::Completed,
            ExportStatus::Rejected => Self::Rejected,
            ExportStatus::Cancelled => Self::Cancelled,
            ExportStatus::Failed => Self::Failed,
            ExportStatus::ResourceLimit => Self::SceneLimit,
            ExportStatus::ResourceBytes => Self::ByteLimit,
            ExportStatus::SceneCycle => Self::SceneCycle,
        }
    }
}

struct ActiveExport<A> {
    id: ExportRequestId,
    payload: A,
}

pub(crate) struct ExportQueue<A> {
    next_id: ExportRequestId,
    queued: VecDeque<AcceptedExport>,
    active: Option<ActiveExport<A>>,
    outcomes: HashMap<ExportRequestId, ExportOutcome>,
}

impl<A> ExportQueue<A> {
    pub(crate) fn new() -> Self {
        Self {
            next_id: 0,
            queued: VecDeque::new(),
            active: None,
            outcomes: HashMap::new(),
        }
    }

    #[cfg(test)]
    pub(super) fn with_next_id_for_test(next_id: ExportRequestId) -> Self {
        Self {
            next_id,
            ..Self::new()
        }
    }

    pub(super) fn accept(&mut self, mut accepted: AcceptedExport) -> ExportRequestId {
        let id = self.allocate_id();
        accepted.id = id;
        self.queued.push_back(accepted);
        id
    }

    #[cfg(feature = "blood")]
    fn allocate_id(&mut self) -> ExportRequestId {
        let occupied: Vec<_> = self
            .active
            .iter()
            .map(|active| active.id)
            .chain(self.queued.iter().map(|queued| queued.id))
            .chain(self.outcomes.keys().copied())
            .collect();
        request_id(&mut self.next_id, &occupied)
    }

    #[cfg(not(feature = "blood"))]
    fn allocate_id(&mut self) -> ExportRequestId {
        let start = self.next_id;
        loop {
            let candidate = self.next_id;
            self.next_id = self.next_id.wrapping_add(1);
            if self.status(candidate) == ExportStatus::Unknown {
                return candidate;
            }
            assert!(self.next_id != start, "export request id space exhausted");
        }
    }

    pub(super) fn pop_queued(&mut self) -> Option<AcceptedExport> {
        self.queued.pop_front()
    }

    pub(super) fn activate(&mut self, id: ExportRequestId, payload: A) {
        debug_assert!(self.active.is_none());
        self.active = Some(ActiveExport { id, payload });
    }

    pub(super) fn active(&self) -> Option<(ExportRequestId, &A)> {
        self.active
            .as_ref()
            .map(|active| (active.id, &active.payload))
    }

    #[cfg(all(test, feature = "metal"))]
    pub(super) fn active_mut(&mut self) -> Option<(ExportRequestId, &mut A)> {
        self.active
            .as_mut()
            .map(|active| (active.id, &mut active.payload))
    }

    pub(super) fn take_active(&mut self) -> Option<(ExportRequestId, A)> {
        self.active.take().map(|active| (active.id, active.payload))
    }

    pub(super) fn restore_active(&mut self, id: ExportRequestId, payload: A) {
        self.activate(id, payload);
    }

    pub(super) fn terminalize_active(&mut self, outcome: ExportOutcome) {
        let active = self.active.take().expect("terminalizing an active export");
        self.outcomes.insert(active.id, outcome);
    }

    pub(super) fn terminalize(&mut self, id: ExportRequestId, outcome: ExportOutcome) {
        debug_assert_eq!(self.status(id), ExportStatus::Unknown);
        self.outcomes.insert(id, outcome);
    }

    pub(super) fn status(&self, id: ExportRequestId) -> ExportStatus {
        #[cfg(feature = "blood")]
        {
            match self.position(id) {
                QueuePosition::Active => return ExportStatus::Active,
                QueuePosition::Queued(_) => return ExportStatus::Queued,
                QueuePosition::Absent => {}
            }
        }
        #[cfg(not(feature = "blood"))]
        {
            if self.active.as_ref().is_some_and(|active| active.id == id) {
                return ExportStatus::Active;
            }
            if self.queued.iter().any(|queued| queued.id == id) {
                return ExportStatus::Queued;
            }
        }
        match self.outcomes.get(&id) {
            Some(ExportOutcome::Completed(_)) => ExportStatus::Completed,
            Some(ExportOutcome::Rejected) => ExportStatus::Rejected,
            Some(ExportOutcome::Cancelled) => ExportStatus::Cancelled,
            Some(ExportOutcome::Failed) => ExportStatus::Failed,
            Some(ExportOutcome::ResourceLimit) => ExportStatus::ResourceLimit,
            Some(ExportOutcome::ResourceBytes) => ExportStatus::ResourceBytes,
            Some(ExportOutcome::SceneCycle) => ExportStatus::SceneCycle,
            None => ExportStatus::Unknown,
        }
    }

    #[cfg(feature = "blood")]
    fn position(&self, id: ExportRequestId) -> QueuePosition {
        queue_position(
            id,
            self.active.as_ref().map(|active| active.id),
            self.queued.iter().map(|queued| queued.id),
        )
    }

    pub(super) fn take_outcome(&mut self, id: ExportRequestId) -> Option<ExportOutcome> {
        self.outcomes.remove(&id)
    }

    #[cfg(feature = "blood")]
    pub(super) fn cancel(&mut self, id: ExportRequestId) -> bool {
        match self.position(id) {
            QueuePosition::Active => {
                self.active.take().expect("located active export");
            }
            QueuePosition::Queued(index) => {
                self.queued.remove(index).expect("located queued export");
            }
            QueuePosition::Absent => return false,
        }
        self.outcomes.insert(id, ExportOutcome::Cancelled);
        true
    }

    #[cfg(not(feature = "blood"))]
    pub(super) fn cancel(&mut self, id: ExportRequestId) -> bool {
        if self.active.as_ref().is_some_and(|active| active.id == id) {
            let active = self.active.take().expect("checked active export");
            self.outcomes.insert(active.id, ExportOutcome::Cancelled);
            return true;
        }
        let Some(index) = self.queued.iter().position(|queued| queued.id == id) else {
            return false;
        };
        let queued = self.queued.remove(index).expect("located queued export");
        self.outcomes.insert(queued.id, ExportOutcome::Cancelled);
        true
    }
}

#[cfg(test)]
mod artifact_report_tests {
    use super::RasterExportArtifact;

    #[test]
    fn raster_program_omissions_use_the_shared_export_report() {
        let mut artifact = RasterExportArtifact {
            bytes: vec![3, 1, 4],
            node_geometry: None,
            effects_omitted: vec![7, 11],
            images_omitted: Vec::new(),
        };
        assert_eq!(artifact.report().to_json(), "[{\"code\":\"effect-rasterization-failed\",\"status\":\"omitted\",\"node\":7},{\"code\":\"effect-rasterization-failed\",\"status\":\"omitted\",\"node\":11}]");
        artifact.effects_omitted.clear();
        assert_eq!(artifact.report().to_json(), "[]");
        artifact.images_omitted.push(5);
        assert_eq!(
            artifact.report().to_json(),
            "[{\"code\":\"image-budget-rejected\",\"status\":\"omitted\",\"node\":5}]"
        );
    }
}
