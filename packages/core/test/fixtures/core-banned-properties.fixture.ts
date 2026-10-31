/**
 * Fixture: Deliberate Core Environment-Free Violations (L13)
 * 
 * Used by security-lint-enforcement.test.ts to prove that Date.now,
 * performance.now, Math.random, and browser globals are strictly banned in core.
 */

export function triggerCoreViolations() {
  // Violation 1: Date.now() banned in core
  const time = Date.now();

  // Violation 2: performance.now() banned in core
  const mono = performance.now();

  // Violation 3: Math.random() banned in core
  const rand = Math.random();

  // Violation 4: browser globals banned in core
  const storage = localStorage.getItem('key');
  const session = sessionStorage.getItem('key');
  const win = window.location.href;
  const doc = document.title;

  return { time, mono, rand, storage, session, win, doc };
}
