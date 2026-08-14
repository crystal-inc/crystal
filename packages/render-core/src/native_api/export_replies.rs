use std::sync::mpsc::SyncSender;

use super::messages::{PdfExport, PdfExportOutcome};
use crate::render::engine::{ExportOutcome, ExportRequestId, ExportStatus};
use crate::render::RenderState;

struct PendingReply {
    id: ExportRequestId,
    outcome: SyncSender<ExportOutcome>,
}

struct PendingPdfReply {
    id: ExportRequestId,
    outcome: SyncSender<PdfExportOutcome>,
}

/// Keeps terminal outcomes addressed to the caller that accepted each request.
/// The renderer owns queue order; this registry owns only reply identity.
pub(crate) struct ExportReplies {
    pending: Vec<PendingReply>,
    pending_pdf: Vec<PendingPdfReply>,
}

impl ExportReplies {
    pub(crate) fn new() -> Self {
        Self {
            pending: Vec::new(),
            pending_pdf: Vec::new(),
        }
    }

    pub(crate) fn insert(&mut self, id: ExportRequestId, outcome: SyncSender<ExportOutcome>) {
        debug_assert!(self.pending.iter().all(|entry| entry.id != id));
        self.pending.push(PendingReply { id, outcome });
    }

    pub(crate) fn has_pending(&self) -> bool {
        !self.pending.is_empty() || !self.pending_pdf.is_empty()
    }

    pub(crate) fn insert_pdf(
        &mut self,
        id: ExportRequestId,
        outcome: SyncSender<PdfExportOutcome>,
    ) {
        debug_assert!(self.pending_pdf.iter().all(|entry| entry.id != id));
        self.pending_pdf.push(PendingPdfReply { id, outcome });
    }

    /// Publish every outcome that became terminal, including a queued request
    /// cancelled while an older request is still active.
    pub(crate) fn publish_ready(&mut self, state: &mut RenderState) {
        let mut index = 0;
        while index < self.pending.len() {
            let id = self.pending[index].id;
            if matches!(
                state.export_status(id),
                ExportStatus::Queued | ExportStatus::Active
            ) {
                index += 1;
                continue;
            }

            let pending = self.pending.remove(index);
            if let Some(outcome) = state.take_export_outcome(id) {
                let _ = pending.outcome.send(outcome);
            }
        }

        let mut index = 0;
        while index < self.pending_pdf.len() {
            let id = self.pending_pdf[index].id;
            if matches!(
                state.pdf_export_status(id),
                ExportStatus::Queued | ExportStatus::Active
            ) {
                index += 1;
                continue;
            }
            let pending = self.pending_pdf.remove(index);
            if let Some(outcome) = state.take_pdf_export_outcome(id) {
                let outcome = PdfExportOutcome::from(outcome.map(|(bytes, report)| PdfExport {
                    bytes,
                    report_json: report.to_json(),
                }));
                let _ = pending.outcome.send(outcome);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_registry_has_no_pending_reply() {
        assert!(!ExportReplies::new().has_pending());
    }
}
