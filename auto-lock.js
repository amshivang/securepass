/**
 * SecurePass Inactivity Auto-Lock Controller
 * Locks the vault after either app-level inactivity (even when the user is active
 * in other OS windows) or OS-wide system idle time reaches the configured limit.
 */

const { AUTO_LOCK_VALUES, DEFAULT_AUTO_LOCK_MINUTES } = require('./renderer/shared-rules');

class AutoLockController {
  constructor({
    initialMinutes = DEFAULT_AUTO_LOCK_MINUTES,
    isUnlocked,
    getSystemIdleSeconds = () => 0,
    now = () => Date.now(),
    onLock
  }) {
    this.isUnlocked = isUnlocked;
    this.getSystemIdleSeconds = getSystemIdleSeconds;
    this.now = now;
    this.onLock = onLock;
    this.minutes = AUTO_LOCK_VALUES.includes(initialMinutes) ? initialMinutes : DEFAULT_AUTO_LOCK_MINUTES;
    this.lastActivityMs = this.now();
    this.timer = null;
  }

  getMinutes() {
    return this.minutes;
  }

  setMinutes(minutes) {
    if (!AUTO_LOCK_VALUES.includes(minutes)) {
      throw new Error('Invalid auto-lock interval.');
    }
    this.minutes = minutes;
    this.recordActivity();
  }

  recordActivity() {
    this.lastActivityMs = this.now();
  }

  check() {
    if (!this.isUnlocked() || this.minutes <= 0) return false;

    const currentMs = this.now();
    if (currentMs < this.lastActivityMs) {
      // System clock moved backward; re-baseline instead of stalling auto-lock.
      this.lastActivityMs = currentMs;
      return false;
    }

    const thresholdSeconds = this.minutes * 60;
    const appIdleSeconds = (currentMs - this.lastActivityMs) / 1000;
    let systemIdleSeconds = 0;
    try {
      const rawIdle = this.getSystemIdleSeconds();
      if (Number.isFinite(rawIdle) && rawIdle >= 0) systemIdleSeconds = rawIdle;
    } catch (_err) {
      // Continue enforcing app-level inactivity if OS idle state is unavailable.
    }

    if (appIdleSeconds >= thresholdSeconds || systemIdleSeconds >= thresholdSeconds) {
      this.onLock('inactivity');
      return true;
    }
    return false;
  }

  start(intervalMs = 1000) {
    this.stop();
    this.timer = setInterval(() => this.check(), intervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = {
  AUTO_LOCK_VALUES,
  DEFAULT_AUTO_LOCK_MINUTES,
  AutoLockController
};
