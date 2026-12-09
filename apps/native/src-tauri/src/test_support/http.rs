//! Loopback HTTP fixtures.

use std::io::Read;

/// Upper bound on a fixture request head; real clients send far less.
const MAX_REQUEST_HEAD: usize = 4096;

/// Reads one request head from a fixture server's socket, up to and including
/// the blank line that ends it.
///
/// A single `read` may return only part of the head when the client's write
/// arrives in pieces, and a fixture that answers then has replied before the
/// request was sent. Returns `None` when the connection ends, fails or exceeds
/// [`MAX_REQUEST_HEAD`] before the head is complete.
pub(crate) fn read_request_head(socket: &mut impl Read) -> Option<Vec<u8>> {
    let mut head = Vec::new();
    let mut chunk = [0; 512];
    loop {
        let read = socket.read(&mut chunk).ok()?;
        if read == 0 {
            return None;
        }
        head.extend_from_slice(&chunk[..read]);
        if let Some(end) = head.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
            head.truncate(end + 4);
            return Some(head);
        }
        if head.len() > MAX_REQUEST_HEAD {
            return None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::read_request_head;

    /// Yields its bytes a few at a time, as a socket may.
    struct Trickle<'a>(&'a [u8]);

    impl std::io::Read for Trickle<'_> {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            let count = self.0.len().min(buffer.len()).min(3);
            buffer[..count].copy_from_slice(&self.0[..count]);
            self.0 = &self.0[count..];
            Ok(count)
        }
    }

    #[test]
    fn reads_a_head_delivered_in_pieces() {
        let head = read_request_head(&mut Trickle(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n"));
        assert_eq!(
            head.as_deref(),
            Some(&b"GET / HTTP/1.1\r\nHost: x\r\n\r\n"[..])
        );
    }

    #[test]
    fn refuses_a_connection_that_ends_before_the_head() {
        assert_eq!(read_request_head(&mut Trickle(b"GET / HTTP/1.1\r\n")), None);
    }

    #[test]
    fn refuses_an_unbounded_head() {
        let endless = vec![b'a'; 10_000];
        assert_eq!(read_request_head(&mut Trickle(&endless)), None);
    }
}
