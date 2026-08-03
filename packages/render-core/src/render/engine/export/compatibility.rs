use std::collections::VecDeque;

/// Ordered request ids retained only for the current wasm bytes-taking ABI.
pub struct OrderedExportIds {
    ids: VecDeque<u32>,
}

impl OrderedExportIds {
    pub fn new() -> Self {
        Self {
            ids: VecDeque::new(),
        }
    }

    pub fn push(&mut self, id: u32) {
        self.ids.push_back(id);
    }

    pub fn front(&self) -> Option<u32> {
        self.ids.front().copied()
    }

    pub fn pop(&mut self) -> Option<u32> {
        self.ids.pop_front()
    }

    pub fn reset(&mut self) {
        self.ids.clear();
    }
}

impl Default for OrderedExportIds {
    fn default() -> Self {
        Self::new()
    }
}

/// Replace one compatibility generation and discard every id from the old one.
pub fn replace_compatibility_state<T>(
    state: &mut Option<T>,
    ids: &mut OrderedExportIds,
    next: Option<T>,
) {
    ids.reset();
    *state = next;
}
