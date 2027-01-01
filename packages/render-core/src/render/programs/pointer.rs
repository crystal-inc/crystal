//! The pointer programs read: what the host publishes (`set_program_pointer`,
//! in WORLD space) and what one logical frame samples from it. Every tile of a
//! logical frame reads one [`ProgramPointerFrame`], so a program never sees
//! two pointers in one picture.

/// `set_program_pointer` flag: a pointer is over the canvas.
pub const PROGRAM_POINTER_PRESENT: u32 = 1;
/// `set_program_pointer` flag: the primary button is held.
pub const PROGRAM_POINTER_PRESSED: u32 = 2;

/// The pointer as the host last published it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ProgramPointer {
    /// World position, or `None` when no pointer is over the canvas.
    pub world: Option<[f32; 2]>,
    /// The primary button is held. An absent pointer presses nothing.
    pub pressed: bool,
}

impl ProgramPointer {
    /// The pointer `set_program_pointer(world_x, world_y, flags)` describes.
    /// A non-finite position reads as no pointer.
    pub fn from_wire(world_x: f32, world_y: f32, flags: u32) -> Self {
        #[cfg(feature = "blood")]
        let flags = super::blood_runtime::pointer_bits(world_x, world_y, flags);
        #[cfg(feature = "blood")]
        let present = flags & PROGRAM_POINTER_PRESENT != 0;
        #[cfg(not(feature = "blood"))]
        let present =
            flags & PROGRAM_POINTER_PRESENT != 0 && world_x.is_finite() && world_y.is_finite();
        Self {
            world: present.then_some([world_x, world_y]),
            pressed: present && flags & PROGRAM_POINTER_PRESSED != 0,
        }
    }
}

/// What one logical frame shows pointer-reading programs.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ProgramPointerFrame {
    /// The pointer the previous logical frame sampled (`prevPointer`).
    pub prev: Option<[f32; 2]>,
    /// The pointer this logical frame sampled (`pointer`).
    pub current: Option<[f32; 2]>,
    pub pressed: bool,
}

impl ProgramPointerFrame {
    /// The logical frame that follows this one while the host's pointer is
    /// `input`.
    pub fn next(self, input: ProgramPointer) -> Self {
        Self {
            prev: self.current,
            current: input.world,
            pressed: input.pressed,
        }
    }

    /// Whether the next logical frame would show a pointer-reading program
    /// anything this one does not: a move, a press, or `prevPointer` still
    /// catching up with a pointer that stopped.
    pub fn changes_with(self, input: ProgramPointer) -> bool {
        #[cfg(feature = "blood")]
        {
            super::blood_runtime::pointer_changed(
                self.prev,
                self.current,
                input.world,
                self.pressed,
                input.pressed,
            )
        }
        #[cfg(not(feature = "blood"))]
        {
            self.next(input) != self
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_say_present_and_pressed() {
        assert_eq!(
            ProgramPointer::from_wire(1.0, 2.0, PROGRAM_POINTER_PRESENT | PROGRAM_POINTER_PRESSED),
            ProgramPointer {
                world: Some([1.0, 2.0]),
                pressed: true
            }
        );
        assert_eq!(
            ProgramPointer::from_wire(1.0, 2.0, 0),
            ProgramPointer::default()
        );
        // Absent presses nothing; a non-finite position is no pointer.
        assert_eq!(
            ProgramPointer::from_wire(1.0, 2.0, PROGRAM_POINTER_PRESSED),
            ProgramPointer::default()
        );
        assert_eq!(
            ProgramPointer::from_wire(f32::NAN, 2.0, PROGRAM_POINTER_PRESENT),
            ProgramPointer::default()
        );
    }

    #[test]
    fn a_stopped_pointer_settles_after_prev_catches_up() {
        let input = ProgramPointer::from_wire(5.0, 5.0, PROGRAM_POINTER_PRESENT);
        let frame = ProgramPointerFrame::default();
        assert!(frame.changes_with(input));
        let moved = frame.next(input);
        assert_eq!(moved.prev, None);
        assert_eq!(moved.current, Some([5.0, 5.0]));
        assert!(moved.changes_with(input), "prev still trails");
        let held = moved.next(input);
        assert_eq!(held.prev, Some([5.0, 5.0]));
        assert!(!held.changes_with(input));
    }
}
