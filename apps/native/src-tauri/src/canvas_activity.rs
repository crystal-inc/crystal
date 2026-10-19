//! Visibility ownership survives WebView reloads because the Metal layer does.
#[derive(Default)]
pub(crate) struct CanvasActivity {
    generation: u64,
    owner: Option<u64>,
}

impl CanvasActivity {
    pub(crate) fn activate(&mut self) -> Result<u64, String> {
        self.generation = self
            .generation
            .checked_add(1)
            .ok_or_else(|| "canvas activation generation exhausted".to_string())?;
        self.owner = Some(self.generation);
        Ok(self.generation)
    }

    /// A previous WebView's delayed cleanup cannot hide its replacement.
    pub(crate) fn release(&mut self, owner: u64) -> bool {
        if self.owner != Some(owner) {
            return false;
        }
        self.owner = None;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_current_activation_can_hide_the_canvas_across_reloads() {
        let mut state = CanvasActivity::default();
        let first = state.activate().unwrap();
        let second = state.activate().unwrap();
        assert!(!state.release(first));
        assert!(state.release(second));
        assert!(!state.release(second));
        let third = state.activate().unwrap();
        assert!(!state.release(second));
        assert!(state.release(third));
    }
}
