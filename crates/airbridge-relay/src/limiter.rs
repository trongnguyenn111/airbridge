//! Monotonic sliding-window rate limiter matching `scripts/relay.mjs`.

use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};

const MAX_TRACKED_KEYS: usize = 16_384;

pub struct SlidingWindowLimiter {
    max_hits: usize,
    window: Duration,
    buckets: HashMap<String, VecDeque<Instant>>,
}

impl SlidingWindowLimiter {
    pub fn new(max_hits: usize, window: Duration) -> Self {
        Self {
            max_hits,
            window,
            buckets: HashMap::new(),
        }
    }

    fn prune(list: &mut VecDeque<Instant>, now: Instant, window: Duration) {
        while let Some(&oldest) = list.front() {
            if now.saturating_duration_since(oldest) >= window {
                list.pop_front();
            } else {
                break;
            }
        }
    }

    /// Returns true if `key` has already reached `max_hits` within the sliding window.
    pub fn is_limited(&mut self, key: &str, now: Instant) -> bool {
        let Some(list) = self.buckets.get_mut(key) else {
            return false;
        };
        Self::prune(list, now, self.window);
        if list.is_empty() {
            self.buckets.remove(key);
            return false;
        }
        list.len() >= self.max_hits
    }

    /// Records a hit if below `max_hits`. Returns `true` if allowed, `false` if rate-limited.
    pub fn hit(&mut self, key: &str, now: Instant) -> bool {
        if self.max_hits == 0 {
            return false;
        }
        if !self.buckets.contains_key(key) && self.buckets.len() >= MAX_TRACKED_KEYS {
            self.sweep(now);
            if self.buckets.len() >= MAX_TRACKED_KEYS {
                // Evict one arbitrary bucket if completely saturated under an IP-spray flood.
                if let Some(evict_key) = self.buckets.keys().next().cloned() {
                    self.buckets.remove(&evict_key);
                }
            }
        }
        let list = self.buckets.entry(key.to_string()).or_default();
        Self::prune(list, now, self.window);
        if list.len() >= self.max_hits {
            return false;
        }
        list.push_back(now);
        true
    }

    pub fn sweep(&mut self, now: Instant) {
        let window = self.window;
        self.buckets.retain(|_, list| {
            Self::prune(list, now, window);
            !list.is_empty()
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sliding_window_limits_and_expires() {
        let mut lim = SlidingWindowLimiter::new(3, Duration::from_secs(60));
        let t0 = Instant::now();
        assert!(!lim.is_limited("1.2.3.4", t0));
        assert!(lim.hit("1.2.3.4", t0));
        assert!(lim.hit("1.2.3.4", t0 + Duration::from_secs(1)));
        assert!(lim.hit("1.2.3.4", t0 + Duration::from_secs(2)));
        assert!(lim.is_limited("1.2.3.4", t0 + Duration::from_secs(3)));
        assert!(!lim.hit("1.2.3.4", t0 + Duration::from_secs(3)));

        // After 60s from first hit, oldest expires and one slot opens.
        let t61 = t0 + Duration::from_secs(60);
        assert!(!lim.is_limited("1.2.3.4", t61));
        assert!(lim.hit("1.2.3.4", t61));
        assert!(lim.is_limited("1.2.3.4", t61));

        // After all expire, sweep clears bucket.
        lim.sweep(t0 + Duration::from_secs(121));
        assert!(!lim.is_limited("1.2.3.4", t0 + Duration::from_secs(121)));
    }
}
