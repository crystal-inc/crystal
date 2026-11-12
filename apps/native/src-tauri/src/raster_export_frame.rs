use render_core::render::engine::{ExportOutcome, RasterExportStatus};

/// V1: [version:u8][raster status:u8][has geometry:u8][optional 4×i32 LE][image bytes].
/// Shared by every addressed native raster export (node, selection and region).
pub(crate) fn raster_export_response(outcome: ExportOutcome) -> tauri::ipc::Response {
    let status = RasterExportStatus::for_outcome(&outcome).code() as u8;
    let ExportOutcome::Completed(artifact) = outcome else {
        return tauri::ipc::Response::new(vec![1, status, 0]);
    };
    let mut framed =
        Vec::with_capacity(3 + artifact.node_geometry.map_or(0, |_| 16) + artifact.bytes.len());
    framed.extend_from_slice(&[1, status, u8::from(artifact.node_geometry.is_some())]);
    if let Some(geometry) = artifact.node_geometry {
        for value in geometry {
            framed.extend_from_slice(&value.to_le_bytes());
        }
    }
    framed.extend_from_slice(&artifact.bytes);
    tauri::ipc::Response::new(framed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::ipc::{InvokeResponseBody, IpcResponse};

    fn frame_raster_export(outcome: ExportOutcome) -> Vec<u8> {
        match raster_export_response(outcome).body().expect("IPC body") {
            InvokeResponseBody::Raw(bytes) => bytes,
            InvokeResponseBody::Json(_) => {
                panic!("raster exports must never serialize image bytes to JSON")
            }
        }
    }
    use render_core::render::engine::RasterExportArtifact;

    #[test]
    fn image_bytes_and_signed_geometry_travel_in_one_binary_frame() {
        let framed = frame_raster_export(ExportOutcome::Completed(RasterExportArtifact {
            bytes: vec![3, 1, 4],
            node_geometry: Some([-7, -9, 23, 11]),
            effects_omitted: Vec::new(),
        }));
        assert_eq!(
            framed,
            vec![
                1, 3, 1, 249, 255, 255, 255, 247, 255, 255, 255, 23, 0, 0, 0, 11, 0, 0, 0, 3, 1, 4
            ]
        );
    }

    #[test]
    fn region_images_need_no_node_geometry() {
        assert_eq!(
            frame_raster_export(ExportOutcome::Completed(RasterExportArtifact {
                bytes: vec![3, 1, 4],
                node_geometry: None,
                effects_omitted: Vec::new(),
            })),
            vec![1, 3, 0, 3, 1, 4]
        );
    }

    #[test]
    fn every_terminal_failure_keeps_the_shared_raster_status() {
        for (outcome, code) in [
            (ExportOutcome::Rejected, 4),
            (ExportOutcome::Cancelled, 5),
            (ExportOutcome::Failed, 6),
            (ExportOutcome::ResourceLimit, 7),
            (ExportOutcome::SceneCycle, 8),
            (ExportOutcome::ResourceBytes, 9),
        ] {
            assert_eq!(frame_raster_export(outcome), vec![1, code, 0]);
        }
    }
}
