//! Per-thread recycled buffers for work that runs once per painted tile: grid
//! queries, ancestor closures, paint trees and content hashes. A buffer taken
//! here and given back keeps its capacity, so a steady frame allocates nothing
//! for them. Owner: the render thread; each pool holds at most
//! `MAX_POOLED` buffers of at most `MAX_RETAINED` elements (larger ones drop).
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

const MAX_POOLED: usize = 16;
pub(crate) const MAX_RETAINED: usize = 1 << 16;

pub(crate) trait Reusable: Default {
    fn reset(&mut self);
    fn retained(&self) -> usize;
}

impl<T> Reusable for Vec<T> {
    fn reset(&mut self) {
        self.clear();
    }
    fn retained(&self) -> usize {
        self.capacity()
    }
}

impl<T: Eq + std::hash::Hash> Reusable for HashSet<T> {
    fn reset(&mut self) {
        self.clear();
    }
    fn retained(&self) -> usize {
        self.capacity()
    }
}

impl<K: Eq + std::hash::Hash, V> Reusable for HashMap<K, V> {
    fn reset(&mut self) {
        self.clear();
    }
    fn retained(&self) -> usize {
        self.capacity()
    }
}

/// One type's pool. Declare with [`scratch_pool!`].
pub(crate) struct Pool<T: 'static>(pub(crate) &'static std::thread::LocalKey<RefCell<Vec<T>>>);

impl<T> Clone for Pool<T> {
    fn clone(&self) -> Self {
        *self
    }
}
impl<T> Copy for Pool<T> {}

/// A buffer that goes back to its pool when dropped.
pub(crate) struct Recycled<T: Reusable + 'static> {
    value: T,
    pool: Pool<T>,
}

impl<T: Reusable> std::ops::Deref for Recycled<T> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.value
    }
}

impl<T: Reusable> std::ops::DerefMut for Recycled<T> {
    fn deref_mut(&mut self) -> &mut T {
        &mut self.value
    }
}

impl<T: Reusable> Drop for Recycled<T> {
    fn drop(&mut self) {
        self.pool.give(std::mem::take(&mut self.value));
    }
}

impl<T: Reusable> Pool<T> {
    /// An empty buffer, recycled when one is available.
    fn take(&self) -> T {
        self.0
            .try_with(|pool| pool.borrow_mut().pop())
            .ok()
            .flatten()
            .unwrap_or_default()
    }

    /// A clean buffer whose allocation returns to this pool on drop.
    pub(crate) fn acquire(self) -> Recycled<T> {
        Recycled {
            value: self.take(),
            pool: self,
        }
    }

    /// Return a buffer for reuse; it is cleared here.
    fn give(&self, mut value: T) {
        if value.retained() == 0 || value.retained() > MAX_RETAINED {
            return;
        }
        value.reset();
        let _ = self.0.try_with(|pool| {
            let mut pool = pool.borrow_mut();
            if pool.len() < MAX_POOLED {
                pool.push(value);
            }
        });
    }
}

/// `scratch_pool!(vis NAME: Type)` declares a per-thread [`Pool`] named `NAME`.
macro_rules! scratch_pool {
    ($vis:vis $name:ident : $ty:ty) => {
        $vis const $name: $crate::scratch::Pool<$ty> = {
            ::std::thread_local! {
                static POOL: ::std::cell::RefCell<Vec<$ty>> =
                    const { ::std::cell::RefCell::new(Vec::new()) };
            }
            $crate::scratch::Pool(&POOL)
        };
    };
}
pub(crate) use scratch_pool;

scratch_pool!(pub(crate) ID_SETS: HashSet<u32>);
scratch_pool!(pub(crate) ID_VECS: Vec<u32>);

/// Counts this thread's heap allocations, for zero-allocation tests.
#[cfg(test)]
pub(crate) mod counting {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::cell::Cell;

    thread_local! {
        static COUNT: Cell<u64> = const { Cell::new(0) };
    }

    pub(crate) struct Counting;

    unsafe impl GlobalAlloc for Counting {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            let _ = COUNT.try_with(|count| count.set(count.get() + 1));
            unsafe { System.alloc(layout) }
        }
        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            unsafe { System.dealloc(ptr, layout) }
        }
        unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
            let _ = COUNT.try_with(|count| count.set(count.get() + 1));
            unsafe { System.realloc(ptr, layout, size) }
        }
    }

    #[global_allocator]
    static GLOBAL: Counting = Counting;

    /// Allocations this thread made while running `work`.
    pub(crate) fn allocations(work: impl FnOnce()) -> u64 {
        let before = COUNT.with(Cell::get);
        work();
        COUNT.with(Cell::get) - before
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_returned_buffer_is_reused_empty_with_its_capacity() {
        let mut set = ID_SETS.acquire();
        set.extend(0..100);
        drop(set);
        let mut again = ID_SETS.acquire();
        assert!(again.is_empty() && again.capacity() >= 100);
        assert_eq!(counting::allocations(|| again.extend(0..100)), 0);
    }
}
