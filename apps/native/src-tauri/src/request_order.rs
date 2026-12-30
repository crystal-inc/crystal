//! The page numbers the canvas requests it sends without waiting for the ones before them.
//! Each takes its turn here first, so they reach the renderer in the page's order.
//!
//! What the page would not have sent, had it waited, does not run either: a request whose
//! failure ends the page's host refuses the ones behind it, and so do the end of that host
//! and a newer host of the same output.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tauri::http::HeaderMap;
use tauri::ipc::Request;
use tokio::sync::watch;
use tokio::time::timeout;

use crate::canvas_outputs::output_id;

const HEADER: &str = "x-crystal-request-order";

/// Requests arrive in the order they were sent, so a number still missing after this long
/// was refused before it got here. A request that runs is waited for without a limit.
const MISSING_AFTER: Duration = Duration::from_millis(if cfg!(test) { 50 } else { 5_000 });

#[derive(Clone, Copy, Default)]
struct Progress {
    next: u64,
    running: bool,
    ended: bool,
}

struct Line {
    host: u64,
    progress: watch::Sender<Progress>,
}

/// One line of requests per canvas output, for the newest host the page made for it.
#[derive(Default)]
pub struct RequestOrder(Mutex<HashMap<String, Arc<Line>>>);

/// Held while a request runs. The next one starts when it is dropped.
#[must_use]
pub struct Turn(Option<(Arc<Line>, u64)>);

impl Turn {
    fn end_line(&self) {
        if let Some((line, _)) = &self.0 {
            line.end();
        }
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        if let Some((line, number)) = &self.0 {
            line.progress.send_modify(|progress| {
                progress.next = number + 1;
                progress.running = false;
            });
        }
    }
}

impl Line {
    fn end(&self) {
        self.progress.send_modify(|progress| progress.ended = true);
    }

    async fn turn(self: Arc<Self>, number: u64) -> Result<Turn, String> {
        let mut progress = self.progress.subscribe();
        loop {
            let seen = *progress.borrow_and_update();
            if seen.ended {
                return Err("canvas host has ended".into());
            }
            if seen.next >= number && !seen.running {
                self.progress
                    .send_modify(|progress| progress.running = true);
                return Ok(Turn(Some((self, number))));
            }
            if seen.running {
                // The sender is held by this line, so it cannot be gone.
                let _ = progress.changed().await;
            } else if timeout(MISSING_AFTER, progress.changed()).await.is_err() {
                self.end();
                return Err(format!("canvas request {} never arrived", seen.next));
            }
        }
    }
}

impl RequestOrder {
    /// Runs a request the page's host does not survive the failure of.
    pub async fn run<T>(
        &self,
        request: &Request<'_>,
        work: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let turn = self.turn(request).await?;
        Self::run_in(turn, work).await
    }

    /// For a request that may fail on its own. Take it before anything that can: the
    /// requests behind wait for this number. One without a number has travelled alone.
    pub async fn turn(&self, request: &Request<'_>) -> Result<Turn, String> {
        self.numbered_turn(output_id(request)?, request.headers())
            .await
    }

    /// Nothing more comes for this output, and what still waits is refused.
    pub fn close(&self, output: &str) {
        if let Some(line) = self.lines().remove(output) {
            line.end();
        }
    }

    /// The same for a request that has taken its turn already.
    pub async fn run_in<T>(
        turn: Turn,
        work: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let result = work.await;
        if result.is_err() {
            turn.end_line();
        }
        result
    }

    async fn numbered_turn(&self, output: &str, headers: &HeaderMap) -> Result<Turn, String> {
        let Some(value) = headers.get(HEADER) else {
            return Ok(Turn(None));
        };
        let (host, place) = value
            .to_str()
            .ok()
            .and_then(|value| value.split_once(':'))
            .and_then(|(host, place)| Some((host.parse::<u64>().ok()?, place)))
            .ok_or("invalid canvas request order")?;
        if place == "end" {
            // The release of the canvas carries it, and runs whichever host is current.
            if let Some(line) = self.lines().get(output).filter(|line| line.host == host) {
                line.end();
            }
            return Ok(Turn(None));
        }
        let number = place
            .parse::<u64>()
            .map_err(|_| "invalid canvas request order")?;
        self.line(output, host)?.turn(number).await
    }

    fn line(&self, output: &str, host: u64) -> Result<Arc<Line>, String> {
        let mut lines = self.lines();
        if let Some(line) = lines.get(output) {
            if line.host == host {
                return Ok(line.clone());
            }
            if line.host > host {
                return Err("canvas host was replaced".into());
            }
            line.end();
        }
        let line = Arc::new(Line {
            host,
            progress: watch::Sender::new(Progress::default()),
        });
        lines.insert(output.to_owned(), line.clone());
        Ok(line)
    }

    fn lines(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Line>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: &str = "main-canvas";

    fn numbered(value: &str) -> HeaderMap {
        HeaderMap::from_iter([(
            tauri::http::HeaderName::from_static(HEADER),
            value.parse().unwrap(),
        )])
    }

    /// Sends a request that notes its name when it runs and then ends with `outcome`.
    fn send(
        order: &Arc<RequestOrder>,
        ran: &Arc<Mutex<Vec<String>>>,
        output: &'static str,
        value: &'static str,
        outcome: Result<(), String>,
    ) -> tokio::task::JoinHandle<Result<(), String>> {
        let (order, ran) = (order.clone(), ran.clone());
        tokio::spawn(async move {
            let turn = order.numbered_turn(output, &numbered(value)).await?;
            RequestOrder::run_in(turn, async {
                ran.lock().unwrap().push(format!("{output} {value}"));
                tokio::task::yield_now().await;
                outcome
            })
            .await
        })
    }

    fn setup() -> (Arc<RequestOrder>, Arc<Mutex<Vec<String>>>) {
        Default::default()
    }

    #[tokio::test]
    async fn a_request_that_arrives_early_runs_after_the_ones_before_it() {
        let (order, ran) = setup();
        let sent: Vec<_> = ["1:2", "1:0", "1:3", "1:1"]
            .map(|value| send(&order, &ran, MAIN, value, Ok(())))
            .into();
        for request in sent {
            request.await.unwrap().unwrap();
        }
        assert_eq!(
            *ran.lock().unwrap(),
            ["1:0", "1:1", "1:2", "1:3"].map(|value| format!("{MAIN} {value}"))
        );
    }

    #[tokio::test]
    async fn a_failed_size_or_image_refuses_the_frame_behind_it() {
        let (order, ran) = setup();
        let sent = [
            send(&order, &ran, MAIN, "1:0", Ok(())),
            send(&order, &ran, MAIN, "1:1", Err("host dead".into())),
            send(&order, &ran, MAIN, "1:2", Ok(())),
        ];
        let mut answers = Vec::new();
        for request in sent {
            answers.push(request.await.unwrap().is_ok());
        }
        assert_eq!(answers, [true, false, false]);
        assert_eq!(ran.lock().unwrap().len(), 2);
        // Also one that arrives later.
        assert!(send(&order, &ran, MAIN, "1:3", Ok(()))
            .await
            .unwrap()
            .is_err());
    }

    #[tokio::test]
    async fn a_request_that_may_fail_on_its_own_lets_the_next_one_run() {
        let (order, _) = setup();
        let turn = order.numbered_turn(MAIN, &numbered("1:0")).await.unwrap();
        drop(turn);
        assert!(order.numbered_turn(MAIN, &numbered("1:1")).await.is_ok());
    }

    #[tokio::test]
    async fn a_closed_file_draws_nothing_that_was_still_on_the_way() {
        let (order, ran) = setup();
        let running = order.numbered_turn(MAIN, &numbered("1:0")).await.unwrap();
        let waiting = send(&order, &ran, MAIN, "1:1", Ok(()));
        tokio::task::yield_now().await;
        assert!(order.numbered_turn(MAIN, &numbered("1:end")).await.is_ok());
        drop(running);
        assert!(waiting.await.unwrap().is_err());
        assert!(ran.lock().unwrap().is_empty());
        // The next file has a host of its own.
        assert!(order.numbered_turn(MAIN, &numbered("2:0")).await.is_ok());
    }

    #[tokio::test]
    async fn a_newer_host_refuses_the_late_requests_of_the_one_before() {
        let (order, ran) = setup();
        let waiting = send(&order, &ran, MAIN, "1:1", Ok(()));
        tokio::task::yield_now().await;
        assert!(order.numbered_turn(MAIN, &numbered("2:0")).await.is_ok());
        assert!(waiting.await.unwrap().is_err());
        assert!(order.numbered_turn(MAIN, &numbered("1:0")).await.is_err());
        // Its release of the canvas still runs, and ends nothing of the newer one.
        assert!(order.numbered_turn(MAIN, &numbered("1:end")).await.is_ok());
        assert!(order.numbered_turn(MAIN, &numbered("2:1")).await.is_ok());
    }

    #[tokio::test]
    async fn a_number_that_never_arrives_is_given_up() {
        let (order, ran) = setup();
        let early = [
            send(&order, &ran, MAIN, "1:1", Ok(())),
            send(&order, &ran, MAIN, "1:2", Ok(())),
        ];
        for request in early {
            assert!(request.await.unwrap().is_err());
        }
        assert!(order.numbered_turn(MAIN, &numbered("1:0")).await.is_err());
        assert!(ran.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_long_request_is_waited_for() {
        let (order, ran) = setup();
        let long = order.numbered_turn(MAIN, &numbered("1:0")).await.unwrap();
        let waiting = send(&order, &ran, MAIN, "1:1", Ok(()));
        tokio::time::sleep(MISSING_AFTER * 4).await;
        assert!(!waiting.is_finished());
        drop(long);
        assert!(waiting.await.unwrap().is_ok());
    }

    #[tokio::test]
    async fn two_canvases_do_not_wait_for_each_other() {
        let (order, ran) = setup();
        let _held = order.numbered_turn(MAIN, &numbered("1:0")).await.unwrap();
        for value in ["2:0", "2:1"] {
            let sent = send(&order, &ran, "split", value, Ok(()));
            assert!(sent.await.unwrap().is_ok());
        }
        assert!(order.numbered_turn(MAIN, &HeaderMap::new()).await.is_ok());
        assert!(order.numbered_turn(MAIN, &numbered("1")).await.is_err());
    }

    #[tokio::test]
    async fn closing_an_output_refuses_what_still_waits_for_it() {
        let (order, ran) = setup();
        let waiting = send(&order, &ran, "split", "1:5", Ok(()));
        tokio::task::yield_now().await;
        order.close("split");
        assert!(waiting.await.unwrap().is_err());
    }
}
