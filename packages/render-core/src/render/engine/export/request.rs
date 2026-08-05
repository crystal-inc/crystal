use crate::scene::modifiers::Modifiers;
use crate::scene::versioned::ScenePin;

pub type ExportRequestId = u32;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NodeExportRequest {
    pub node_id: u32,
    pub scale: f32,
    pub format: u32,
    pub quality: u32,
    pub contents_only: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ExportRequest {
    Node(NodeExportRequest),
    Region(super::RegionExportRequest),
}

impl From<NodeExportRequest> for ExportRequest {
    fn from(request: NodeExportRequest) -> Self {
        Self::Node(request)
    }
}

pub(super) struct AcceptedExport {
    pub id: ExportRequestId,
    pub request: ExportRequest,
    pub pin: ScenePin,
    pub modifiers: Modifiers,
}

impl AcceptedExport {
    pub(super) fn new(request: ExportRequest, pin: ScenePin, modifiers: Modifiers) -> Self {
        Self {
            id: 0,
            request,
            pin,
            modifiers,
        }
    }
}
