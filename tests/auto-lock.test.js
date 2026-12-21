const assert = require('assert');
const { AutoLockController, AUTO_LOCK_VALUES } = require('../auto-lock');

console.log('Testing AutoLockController...');

// 1. Supported intervals match UI settings
assert.deepStrictEqual(AUTO_LOCK_VALUES, [0, 1, 5, 15, 30, 60]);

// 2. Does not lock when vault is already locked
{
  let lockedCount = 0;
  let nowMs = 1_000_000;
  const controller = new AutoLockController({
    initialMinutes: 1,
    isUnlocked: () => false,
    getSystemIdleSeconds: () => 9999,
    now: () => nowMs,
    onLock: () => { lockedCount++; }
  });
  nowMs += 120_000;
  assert.strictEqual(controller.check(), false);
  assert.strictEqual(lockedCount, 0);
}

// 3. Does not lock when autoLockMinutes is 0 (Never)
{
  let lockedCount = 0;
  let nowMs = 1_000_000;
  const controller = new AutoLockController({
    initialMinutes: 0,
    isUnlocked: () => true,
    getSystemIdleSeconds: () => 9999,
    now: () => nowMs,
    onLock: () => { lockedCount++; }
  });
  nowMs += 7_200_000;
  assert.strictEqual(controller.check(), false);
  assert.strictEqual(lockedCount, 0);
}

// 4. Locks on app inactivity even when OS-wide system idle is 0 (user active in other apps)
{
  let unlocked = true;
  const reasons = [];
  let nowMs = 1_000_000;
  const controller = new AutoLockController({
    initialMinutes: 1,
    isUnlocked: () => unlocked,
    getSystemIdleSeconds: () => 0,
    now: () => nowMs,
    onLock: (reason) => {
      reasons.push(reason);
      unlocked = false;
    }
  });
  controller.recordActivity();
  nowMs += 59_000;
  assert.strictEqual(controller.check(), false, 'Should not lock before 60 seconds');
  nowMs += 1_000;
  assert.strictEqual(controller.check(), true, 'Should lock at 60 seconds even with OS idle = 0');
  assert.deepStrictEqual(reasons, ['inactivity']);
  assert.strictEqual(controller.check(), false, 'Should not fire repeatedly after locking');
}

// 5. recordActivity() resets the countdown
{
  let lockedCount = 0;
  let nowMs = 1_000_000;
  const controller = new AutoLockController({
    initialMinutes: 1,
    isUnlocked: () => true,
    getSystemIdleSeconds: () => 0,
    now: () => nowMs,
    onLock: () => { lockedCount++; }
  });
  controller.recordActivity();
  nowMs += 45_000;
  assert.strictEqual(controller.check(), false);
  controller.recordActivity();
  nowMs += 45_000;
  assert.strictEqual(controller.check(), false, 'Activity should reset the 1-minute window');
  assert.strictEqual(lockedCount, 0);
  nowMs += 15_000;
  assert.strictEqual(controller.check(), true, 'Should lock 60s after last activity');
  assert.strictEqual(lockedCount, 1);
}

// 6. Defense-in-depth: locks on OS-wide idle time even if app activity timestamp is recent
{
  const reasons = [];
  let nowMs = 1_000_000;
  const controller = new AutoLockController({
    initialMinutes: 5,
    isUnlocked: () => true,
    getSystemIdleSeconds: () => 300,
    now: () => nowMs,
    onLock: (reason) => { reasons.push(reason); }
  });
  controller.recordActivity();
  assert.strictEqual(controller.check(), true);
  assert.deepStrictEqual(reasons, ['inactivity']);
}

// 7. Survives getSystemIdleSeconds() throwing and still enforces app inactivity
{
  const reasons = [];
  let nowMs = 1_000_000;
  const controller = new AutoLockController({
    initialMinutes: 1,
    isUnlocked: () => true,
    getSystemIdleSeconds: () => { throw new Error('OS idle unavailable'); },
    now: () => nowMs,
    onLock: (reason) => { reasons.push(reason); }
  });
  controller.recordActivity();
  nowMs += 60_000;
  assert.strictEqual(controller.check(), true);
  assert.deepStrictEqual(reasons, ['inactivity']);
}

// 8. setMinutes validates input and resets activity timer when changing interval
{
  let nowMs = 1_000_000;
  const controller = new AutoLockController({
    initialMinutes: 15,
    isUnlocked: () => true,
    getSystemIdleSeconds: () => 0,
    now: () => nowMs,
    onLock: () => {}
  });
  controller.recordActivity();
  nowMs += 120_000; // 2 minutes elapsed while set to 15 min
  controller.setMinutes(1);
  assert.strictEqual(controller.getMinutes(), 1);
  assert.strictEqual(controller.check(), false, 'Changing from 15m to 1m should not immediately lock');
  nowMs += 60_000;
  assert.strictEqual(controller.check(), true, 'Should lock 1m after updating preference');

  for (const bad of [-1, 2, 120, NaN, '1', null, undefined]) {
    assert.throws(() => controller.setMinutes(bad), /Invalid auto-lock interval/);
  }
}

// 9. Backward clock jump does not disable auto-lock permanently
{
  let nowMs = 10_000_000;
  const controller = new AutoLockController({
    initialMinutes: 1,
    isUnlocked: () => true,
    getSystemIdleSeconds: () => 0,
    now: () => nowMs,
    onLock: () => {}
  });
  controller.recordActivity();
  nowMs = 5_000_000; // Clock jumped backward
  assert.strictEqual(controller.check(), false, 'Backward jump clamps baseline safely');
  nowMs += 60_000;
  assert.strictEqual(controller.check(), true, 'Still locks 60s after clamped baseline');
}

// 10. Invalid initialMinutes defaults to 15
{
  const controller = new AutoLockController({
    initialMinutes: 999,
    isUnlocked: () => false,
    getSystemIdleSeconds: () => 0,
    onLock: () => {}
  });
  assert.strictEqual(controller.getMinutes(), 15);
}

console.log('✓ All AutoLockController tests passed.');
