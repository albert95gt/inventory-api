/** Length of the fixed window in which failed logins are counted. */
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
/** Failed logins allowed per IP + username in one window. */
export const IP_USERNAME_LIMIT = 5;
/** Failed logins allowed per IP, across all usernames, in one window. */
const IP_LIMIT = 50;
/** Hard cap on stored failure counters, so failed logins cannot exhaust memory. */
const MAX_ENTRIES = 10_000;
/**
 * Hard cap on reservation keys of logins in progress. A login from a new IP
 * needs two. When there is no room, new logins are refused; active
 * reservations are never evicted.
 */
const MAX_IN_FLIGHT_KEYS = 10_000;
/** `Retry-After` when logins still in progress fill a limit or the cap. */
const IN_FLIGHT_RETRY_SECONDS = 1;

interface Entry {
  failures: number;
  windowEnd: number;
}

/** A login that passed the limits and whose result is not known yet. */
export interface PendingLogin {
  /** Authentication failed: counts one failure and ends the reservation. */
  failed(): void;
  /** Authentication succeeded: resets the IP + username counter. */
  succeeded(): void;
  /** Ends the reservation without counting a failure. Safe to call again. */
  release(): void;
}

export type LoginAttempt =
  | { blocked: true; retryAfterSeconds: number }
  | { blocked: false; pending: PendingLogin };

export interface LoginLimiter {
  /**
   * Starts a login from `ip` for `username`, before the password is checked.
   * A login that is not blocked reserves a place under both limits until it
   * ends, so concurrent logins cannot all pass while none has failed yet.
   */
  attempt(ip: string, username: string): LoginAttempt;
  /** Number of stored failure counters. Never above `MAX_ENTRIES`. */
  size(): number;
}

/** In-process limiter for failed logins (ADR-0002, "Login rate limiting"). */
export function createLoginLimiter(now: () => Date): LoginLimiter {
  // Failure counters. A Map iterates in insertion order, which the eviction
  // relies on.
  const entries = new Map<string, Entry>();
  // Logins in progress per key. A key is removed when its count drops to 0.
  // Never more than MAX_IN_FLIGHT_KEYS keys.
  const inFlight = new Map<string, number>();
  let lastSweep = now().getTime();

  // Usernames are case-insensitive at login, so the key is too.
  const ipUsernameKey = (ip: string, username: string) =>
    `ip-username:${ip}\u0000${username.toLowerCase()}`;
  const ipKey = (ip: string) => `ip:${ip}`;

  const activeEntry = (key: string, time: number): Entry | undefined => {
    const entry = entries.get(key);
    return entry && entry.windowEnd > time ? entry : undefined;
  };

  const removeExpired = (time: number) => {
    for (const [key, entry] of entries) {
      if (entry.windowEnd <= time) entries.delete(key);
    }
    lastSweep = time;
  };

  const makeRoom = (time: number) => {
    if (entries.size < MAX_ENTRIES) return;
    removeExpired(time);
    // Still full: evict the oldest entry by insertion order.
    for (const key of entries.keys()) {
      if (entries.size < MAX_ENTRIES) break;
      entries.delete(key);
    }
  };

  const countFailure = (key: string, time: number) => {
    const entry = activeEntry(key, time);
    if (entry) {
      entry.failures += 1;
      return;
    }
    // A new window starts: re-insert so the key moves to the newest position.
    entries.delete(key);
    makeRoom(time);
    entries.set(key, { failures: 1, windowEnd: time + LOGIN_WINDOW_MS });
  };

  const changeInFlight = (key: string, delta: number) => {
    const count = (inFlight.get(key) ?? 0) + delta;
    if (count > 0) inFlight.set(key, count);
    else inFlight.delete(key);
  };

  return {
    attempt(ip, username) {
      const time = now().getTime();
      const usernameKey = ipUsernameKey(ip, username);
      const keysWithLimits = [
        [usernameKey, IP_USERNAME_LIMIT],
        [ipKey(ip), IP_LIMIT],
      ] as const;
      const keys = keysWithLimits.map(([key]) => key);

      let retryAfterMs = 0;
      for (const [key, limit] of keysWithLimits) {
        const entry = activeEntry(key, time);
        const failures = entry?.failures ?? 0;
        if (entry && failures >= limit) {
          // Blocked until the window ends, whatever is in progress.
          retryAfterMs = Math.max(retryAfterMs, entry.windowEnd - time);
        } else if (failures + (inFlight.get(key) ?? 0) >= limit) {
          // Logins in progress may still fail: try again shortly.
          retryAfterMs = Math.max(retryAfterMs, IN_FLIGHT_RETRY_SECONDS * 1000);
        }
      }
      const newKeys = keys.filter((key) => !inFlight.has(key)).length;
      if (inFlight.size + newKeys > MAX_IN_FLIGHT_KEYS) {
        // No room for this reservation: refuse rather than evict another.
        retryAfterMs = Math.max(retryAfterMs, IN_FLIGHT_RETRY_SECONDS * 1000);
      }
      if (retryAfterMs > 0) {
        return {
          blocked: true,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        };
      }

      for (const key of keys) changeInFlight(key, 1);
      let open = true;
      const release = () => {
        if (!open) return;
        open = false;
        for (const key of keys) changeInFlight(key, -1);
      };

      return {
        blocked: false,
        pending: {
          failed() {
            if (!open) return;
            release();
            const failTime = now().getTime();
            // Regular cleanup: at most one full pass per window.
            if (failTime - lastSweep >= LOGIN_WINDOW_MS) {
              removeExpired(failTime);
            }
            for (const key of keys) countFailure(key, failTime);
          },
          succeeded() {
            if (!open) return;
            release();
            entries.delete(usernameKey);
          },
          release,
        },
      };
    },

    size() {
      return entries.size;
    },
  };
}
