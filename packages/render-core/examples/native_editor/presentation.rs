//! Camera intents are immutable snapshots. Keep the newest while an earlier
//! commit is awaiting application. A second consumer collects drawable receipts
//! without blocking the input thread or waiting for the GPU before the next commit.
use super::EditorView;
use render_core::native_api::{decode_frame_commit_reply, RenderHost, FRAME_MAGIC};
use render_core::trace::generated_schema_v2::{
    encode_compact_frame_context_v2, CompactFrameContextV2, TraceRefV2, TRACE_PRODUCER_TS,
};
use serde::Serialize;
use std::sync::{mpsc, Arc};
use std::thread::{self, JoinHandle};

#[derive(Clone, Copy)]
pub struct Pose {
    pub view: EditorView,
    pub dpr: f32,
    pub sample: Sample,
}

#[derive(Clone, Copy, Serialize)]
pub struct Sample {
    pub seq: u64,
    pub phase: u32,
    pub input_ms: f64,
}

#[derive(Serialize)]
pub struct Receipt {
    #[serde(flatten)]
    sample: Sample,
    outcome: String,
    frame: Option<u64>,
    displayed_ms: Option<f64>,
}

pub const OWNER: (u64, u64) = (1, 1);

impl Pose {
    pub fn values(&self) -> [f32; 6] {
        let v = self.view;
        [
            v.tx as f32,
            v.ty as f32,
            v.scale,
            (v.width * self.dpr).round(),
            (v.height * self.dpr).round(),
            self.dpr,
        ]
    }
}

// Use the same v2 viewport record and input identities as the desktop client.
// Width and height in RenderHost are backing pixels, translations are world units.
fn frame(p: Pose) -> Vec<u8> {
    let seq = p.sample.seq;
    let context = encode_compact_frame_context_v2(&CompactFrameContextV2 {
        commit_ref: TraceRefV2 {
            producer_id: TRACE_PRODUCER_TS,
            producer_seq: seq,
        },
        cause_ref: None,
        input_seq: Some(seq),
        viewport_revision: Some(seq),
        scene_revision: Some(1),
        gesture_seq: None,
        scenario_step_seq: None,
    })
    .expect("valid editor input sequence");
    let mut bytes = Vec::with_capacity(context.len() + 44);
    bytes.extend(FRAME_MAGIC.to_le_bytes());
    bytes.extend(2u16.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend((context.len() as u32).to_le_bytes());
    bytes.extend(context);
    bytes.extend([2, 0, 0, 0]);
    bytes.extend(24u32.to_le_bytes());
    for value in p.values() {
        bytes.extend(value.to_le_bytes());
    }
    bytes
}

pub struct Stream {
    unchanged: Vec<Sample>,
    input: mpsc::Sender<Pose>,
    commit: JoinHandle<()>,
    display: JoinHandle<Vec<Receipt>>,
}

impl Stream {
    pub fn spawn(host: Arc<RenderHost>, measuring: bool) -> Self {
        let (input, poses) = mpsc::channel::<Pose>();
        let (ack, receipts) = mpsc::channel();
        let recorder = Arc::clone(&host);
        let commit = thread::spawn(move || {
            while let Ok(mut p) = poses.recv() {
                while let Ok(next) = poses.try_recv() {
                    if measuring && ack.send((p.sample, None)).is_err() {
                        return;
                    }
                    p = next;
                }
                let Ok(bytes) = host.frame_commit_presented(frame(p)) else {
                    break;
                };
                let Some(reply) = decode_frame_commit_reply(&bytes) else {
                    break;
                };
                if reply.status < 0 {
                    eprintln!("viewport rejected: {}", reply.status);
                }
                if ack.send((p.sample, Some(reply))).is_err() {
                    break;
                }
            }
        });
        let display = thread::spawn(move || {
            let mut rows = Vec::new();
            for (sample, reply) in receipts {
                let final_reply = reply.and_then(|r| match r.ticket {
                    None => Some(r),
                    Some(ticket) => recorder
                        .frame_presentation(ticket)
                        .ok()
                        .and_then(|b| decode_frame_commit_reply(&b)),
                });
                if !measuring {
                    continue;
                }
                let shown = final_reply
                    .and_then(|r| r.presented)
                    .filter(|shown| shown.input_seq == sample.seq);
                rows.push(Receipt {
                    sample,
                    outcome: final_reply.map_or_else(
                        || {
                            if reply.is_none() {
                                "Merged"
                            } else {
                                "Disconnected"
                            }
                            .into()
                        },
                        |r| format!("{:?}", r.outcome),
                    ),
                    frame: shown.map(|s| s.frame_id),
                    displayed_ms: shown.map(|s| s.presented_at_ms),
                });
            }
            rows
        });
        Self {
            input,
            commit,
            display,
            unchanged: Vec::new(),
        }
    }

    pub fn unchanged(&mut self, sample: Sample) {
        self.unchanged.push(sample);
    }

    pub fn submit(&self, pose: Pose) {
        let _ = self.input.send(pose);
    }

    pub fn finish(self, host: &RenderHost) -> Vec<Receipt> {
        drop(self.input);
        self.commit.join().expect("camera dispatcher");
        // Shutdown also releases any outstanding drawable tickets.
        host.shutdown();
        let mut rows = self.display.join().expect("presentation recorder");
        rows.extend(self.unchanged.into_iter().map(|sample| Receipt {
            sample,
            outcome: "Unchanged".into(),
            frame: None,
            displayed_ms: None,
        }));
        rows.sort_unstable_by_key(|r| r.sample.seq);
        rows
    }
}
