//! Reliability patterns used across Vantora.
//!
//! * **Retry** — `retry()` repeats a failed call to something outside the server (the OCR worker,
//!   the mail server) with exponential backoff and jitter, only for errors worth retrying.
//! * **Circuit breaker** — `breaker(name)` stops calling a dependency that keeps failing: after
//!   `THRESHOLD` failures in a row it opens for `COOLDOWN`, failing fast instead of piling up waits;
//!   then one trial call is let through (half-open) and success closes it again.
//! * **Bulkhead** — `bulkhead(name)` gives each kind of work its own limited pool of slots
//!   (OCR, the OCR worker, email, exports…), so a flood of one can't starve the others or the
//!   requests people are waiting on.
//! * **Saga** — `Saga` runs a multi-step change (files + database rows) step by step and, if a
//!   later step fails, undoes the earlier ones in reverse order (compensations).
//! The transactional outbox is in `outbox.rs`.

use std::{
    collections::HashMap,
    future::Future,
    pin::Pin,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use rand::Rng;
use serde_json::{Value, json};
use tokio::sync::Semaphore;

// ------------------------------------------------------------------ retry

#[derive(Clone, Copy)]
pub struct RetryPolicy {
    pub attempts: u32,
    pub base: Duration,
    pub max: Duration,
}

impl RetryPolicy {
    /// Calls to a local service (the OCR worker): quick retries.
    pub const LOCAL: RetryPolicy = RetryPolicy { attempts: 3, base: Duration::from_millis(300), max: Duration::from_secs(3) };
    /// Calls over the network (the mail server): slower, a little longer.
    pub const NETWORK: RetryPolicy = RetryPolicy { attempts: 4, base: Duration::from_millis(800), max: Duration::from_secs(15) };

    /// Exponential backoff with full jitter: random between 0 and base·2ⁿ (capped).
    pub fn delay(&self, attempt: u32) -> Duration {
        let exp = self.base.saturating_mul(1u32 << attempt.min(16)).min(self.max);
        Duration::from_millis(rand::thread_rng().gen_range(0..=exp.as_millis().max(1) as u64))
    }
}

/// Runs `op` until it succeeds, the error isn't worth retrying, or the attempts run out.
pub async fn retry<T, E, F, Fut>(policy: RetryPolicy, retryable: impl Fn(&E) -> bool, mut op: F) -> Result<T, E>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, E>>,
{
    let mut attempt = 0;
    loop {
        match op().await {
            Ok(v) => return Ok(v),
            Err(e) if attempt + 1 < policy.attempts && retryable(&e) => {
                tokio::time::sleep(policy.delay(attempt)).await;
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

// ------------------------------------------------------------------ circuit breaker

const THRESHOLD: u32 = 5;
const COOLDOWN: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum BreakerState { Closed, Open, HalfOpen }

struct Breaker { failures: u32, opened: Option<Instant>, trial: bool, total_failures: u64, total_calls: u64 }

fn breakers() -> &'static Mutex<HashMap<&'static str, Breaker>> {
    static B: OnceLock<Mutex<HashMap<&'static str, Breaker>>> = OnceLock::new();
    B.get_or_init(Default::default)
}

/// The error a call gets when the breaker is open (the dependency is resting).
#[derive(Debug)]
pub struct Open(pub &'static str);
impl std::fmt::Display for Open {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { write!(f, "{} is unavailable right now (circuit open); trying again shortly", self.0) }
}

/// Whether a call to `name` may go ahead now (closed, or the single trial call when half-open).
pub fn allow(name: &'static str) -> Result<(), Open> {
    let mut m = breakers().lock().unwrap_or_else(|e| e.into_inner());
    let b = m.entry(name).or_insert(Breaker { failures: 0, opened: None, trial: false, total_failures: 0, total_calls: 0 });
    b.total_calls += 1;
    match b.opened {
        None => Ok(()),
        Some(at) if at.elapsed() >= COOLDOWN && !b.trial => { b.trial = true; Ok(()) } // half-open: one trial
        Some(_) => Err(Open(name)),
    }
}

pub fn success(name: &'static str) {
    let mut m = breakers().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(b) = m.get_mut(name) { b.failures = 0; b.opened = None; b.trial = false; }
}

pub fn failure(name: &'static str) {
    let mut m = breakers().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(b) = m.get_mut(name) {
        b.failures += 1;
        b.total_failures += 1;
        if b.trial || b.failures >= THRESHOLD {
            if b.opened.is_none() || b.trial { tracing::warn!("circuit breaker '{name}' opened after {} failure(s)", b.failures); }
            b.opened = Some(Instant::now());
            b.trial = false;
        }
    }
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn state(name: &'static str) -> BreakerState {
    let m = breakers().lock().unwrap_or_else(|e| e.into_inner());
    match m.get(name).and_then(|b| b.opened.map(|o| (o, b.trial))) {
        None => BreakerState::Closed,
        Some((o, trial)) if o.elapsed() >= COOLDOWN || trial => BreakerState::HalfOpen,
        Some(_) => BreakerState::Open,
    }
}

/// A call through the breaker, with retries inside: fails fast while the circuit is open.
pub async fn guarded<T, E, F, Fut>(name: &'static str, policy: RetryPolicy, retryable: impl Fn(&E) -> bool, op: F) -> Result<T, String>
where
    E: std::fmt::Display,
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, E>>,
{
    allow(name).map_err(|e| e.to_string())?;
    match retry(policy, retryable, op).await {
        Ok(v) => { success(name); Ok(v) }
        Err(e) => { failure(name); Err(e.to_string()) }
    }
}

// ------------------------------------------------------------------ bulkhead

/// Slots per kind of work. Each kind waits only for its own slots.
fn size(name: &str) -> usize {
    match name {
        "ocr" => 2,        // receipt reading (CPU heavy)
        "ocr_worker" => 2, // calls to the OpenCV worker
        "email" => 4,      // outgoing mail
        "export" => 2,     // Excel/PDF exports
        _ => 4,
    }
}

pub fn bulkhead(name: &'static str) -> &'static Semaphore {
    static B: OnceLock<Mutex<HashMap<&'static str, &'static Semaphore>>> = OnceLock::new();
    let mut m = B.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
    m.entry(name).or_insert_with(|| Box::leak(Box::new(Semaphore::new(size(name)))))
}

// ------------------------------------------------------------------ saga

type Undo = Box<dyn FnOnce() -> Pin<Box<dyn Future<Output = ()> + Send>> + Send>;

/// A multi-step change: each step that succeeds registers how to undo it. If a later step fails,
/// `fail()` runs the undos newest first, so nothing is left half-done (files without rows, rows
/// without files…). `commit()` forgets them once every step has succeeded.
pub struct Saga { name: &'static str, undo: Vec<(&'static str, Undo)> }

impl Saga {
    pub fn new(name: &'static str) -> Self { Saga { name, undo: vec![] } }

    /// Registers the compensation for a step that just succeeded.
    pub fn done<F, Fut>(&mut self, step: &'static str, undo: F)
    where F: FnOnce() -> Fut + Send + 'static, Fut: Future<Output = ()> + Send + 'static {
        self.undo.push((step, Box::new(move || Box::pin(undo()))));
    }

    /// A step failed: undo everything done so far, newest first.
    pub async fn fail(self, why: &str) {
        tracing::warn!("saga '{}' failed ({why}); undoing {} step(s)", self.name, self.undo.len());
        for (step, undo) in self.undo.into_iter().rev() {
            undo().await;
            tracing::info!("saga '{}': undid {step}", self.name);
        }
    }

    pub fn commit(self) {}
}

// ------------------------------------------------------------------ status (Super Admin)

pub fn status() -> Value {
    let m = breakers().lock().unwrap_or_else(|e| e.into_inner());
    let mut list: Vec<Value> = m.iter().map(|(n, b)| json!({
        "name": n, "state": format!("{:?}", if b.opened.is_none() { BreakerState::Closed } else if b.trial { BreakerState::HalfOpen } else { BreakerState::Open }),
        "failures_in_a_row": b.failures, "calls": b.total_calls, "failures": b.total_failures,
    })).collect();
    list.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    json!({ "breakers": list })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn retries_until_it_works_then_stops_at_the_limit() {
        let fast = RetryPolicy { attempts: 3, base: Duration::from_millis(1), max: Duration::from_millis(2) };
        let mut n = 0;
        let r: Result<u32, &str> = retry(fast, |_| true, || { n += 1; let k = n; async move { if k < 3 { Err("down") } else { Ok(k) } } }).await;
        assert_eq!(r, Ok(3));
        let mut m = 0;
        let r: Result<u32, &str> = retry(fast, |_| true, || { m += 1; async { Err("down") } }).await;
        assert!(r.is_err());
        assert_eq!(m, 3, "never more than the attempts");
        let mut k = 0;
        let r: Result<u32, &str> = retry(fast, |e| *e != "refused", || { k += 1; async { Err("refused") } }).await;
        assert!(r.is_err());
        assert_eq!(k, 1, "errors not worth retrying aren't retried");
    }

    #[test]
    fn breaker_opens_after_repeated_failures_and_closes_on_success() {
        let name = "test-dependency";
        for _ in 0..THRESHOLD { allow(name).unwrap(); failure(name); }
        assert_eq!(state(name), BreakerState::Open);
        assert!(allow(name).is_err(), "fails fast while open");
        success(name);
        assert_eq!(state(name), BreakerState::Closed);
        assert!(allow(name).is_ok());
    }

    #[tokio::test]
    async fn saga_undoes_finished_steps_newest_first() {
        let log = std::sync::Arc::new(Mutex::new(vec![]));
        let mut s = Saga::new("test");
        for step in ["file", "row", "link"] {
            let l = log.clone();
            s.done(step, move || async move { l.lock().unwrap().push(step); });
        }
        s.fail("last step failed").await;
        assert_eq!(*log.lock().unwrap(), vec!["link", "row", "file"]);
    }

    #[tokio::test]
    async fn bulkheads_are_separate() {
        let a = bulkhead("test-a");
        let _all: Vec<_> = futures_lite(a, size("test-a")).await;
        assert_eq!(a.available_permits(), 0);
        assert!(bulkhead("test-b").available_permits() > 0, "a full bulkhead doesn't block another");
    }

    async fn futures_lite(s: &'static Semaphore, n: usize) -> Vec<tokio::sync::SemaphorePermit<'static>> {
        let mut v = vec![];
        for _ in 0..n { v.push(s.acquire().await.unwrap()); }
        v
    }
}
