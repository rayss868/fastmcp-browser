// page-result.js — Pure unwrapping of chrome.scripting.executeScript results.
// Extracted from callPage so the error-surfacing contract is unit-testable:
// a page-engine error (1 MB cap, DOM-walk failure, stale ref) arrives as
// result: undefined with `error` populated; masking it as a navigation/crash
// made snapshot failures on heavy SPAs impossible to debug.

// Returns { ok: true, value } when the page returned a result,
//         { ok: false, error } when the injected func threw (real message kept),
//         { ok: false, error: null } when there is no result AND no error
//         (navigation/crash — the caller decides whether to retry).
export function unwrapInjectionResult(result) {
  const first = result?.[0];
  const value = first?.result;
  if (value !== undefined && value !== null) return { ok: true, value };
  if (first?.error?.message) {
    return {
      ok: false,
      error: Object.assign(new Error(first.error.message), {
        code: first.error.code ?? 'PAGE_ERROR'
      })
    };
  }
  return { ok: false, error: null };
}

// Tells the caller which layer dropped a call, so a bare "tab is not
// accessible" can be diagnosed without a guess. An injection that never
// reached the document (no array at all) is a different failure from one that
// ran and returned nothing (navigation or a dead renderer), and a page-engine
// exception is a third.
export function describeInjectionResult(result) {
  const first = result?.[0];
  if (first?.result !== undefined && first?.result !== null) return 'returned';
  if (first?.error) return 'engine-threw';
  if (Array.isArray(result)) return 'empty-after-injection';
  return 'not-injected';
}
