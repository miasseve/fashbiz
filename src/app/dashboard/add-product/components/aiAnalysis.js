// One AI analysis per set of photos, shared by the two add-product steps.
//
// FirstStep starts it as soon as the photos have settled, so the AI is
// already working while the store looks over their photos. SecondStep then
// picks up that same run instead of starting from zero — or starts one itself
// if there isn't one yet (e.g. "Next" pressed straight away, or a page reload).
//
// The run is keyed by the exact photo URLs in order. A result is only ever
// handed out for the photos it was made from: change, crop, add or remove a
// photo and the old run is dropped (and its request aborted), so it can never
// fill the form for a different set of photos.
//
// Plain module state on purpose: both steps live on the same page, and a full
// reload simply starts fresh.

let current = null; // { key, phase, listeners:Set, promise, startedAt, controller, failed }

const keyFor = (urls) => urls.join("|");

/**
 * Reads the route's newline-delimited answer, reporting each phase, and
 * resolves with the final line: { status, data }.
 */
async function readStream(response, onPhase) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let final = null;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { value, done } = await reader.read();
    if (value) buffered += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.phase) onPhase(msg.phase);
      if (msg.done) final = msg;
    }
    if (done) break;
  }
  if (!final) throw new Error("The AI answer ended early");
  return { status: final.status, data: final.data };
}

/**
 * Starts (or reuses) the analysis for these photos.
 * Returns the run: `promise` resolves with the response body, or rejects with
 * an Error carrying `.response = { status, data }` like axios does, so the
 * caller's fallback code can read `error.response?.data?._meta?.timingId`.
 */
export function startAnalysis(urls, storeId) {
  const key = keyFor(urls);
  if (current && current.key === key && !current.failed) return current;

  cancelAnalysis();

  const controller = new AbortController();
  const run = {
    key,
    phase: "starting",
    listeners: new Set(),
    startedAt: performance.now(),
    controller,
    failed: false,
    promise: null,
  };
  const setPhase = (phase) => {
    run.phase = phase;
    run.listeners.forEach((fn) => fn(phase));
  };

  run.promise = (async () => {
    const response = await fetch("/api/ai/analyze-product", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageUrls: urls, storeId, stream: true }),
      signal: controller.signal,
    });
    let result;
    if (response.headers.get("content-type")?.includes("ndjson")) {
      result = await readStream(response, setPhase);
    } else {
      // e.g. a 400/401 answered before streaming started
      result = { status: response.status, data: await response.json().catch(() => ({})) };
    }
    if (result.status !== 200) {
      const error = new Error(result.data?.errorMessage || `AI analysis failed (${result.status})`);
      error.response = result;
      throw error;
    }
    return result.data;
  })();

  run.promise.catch(() => {
    run.failed = true; // the next startAnalysis for these photos tries again
  });

  current = run;
  return run;
}

/** Follow a run's progress. Returns an unsubscribe function. */
export function onPhase(run, fn) {
  run.listeners.add(fn);
  fn(run.phase);
  return () => run.listeners.delete(fn);
}

/** Drop the current run (photos changed, product saved, ...). */
export function cancelAnalysis() {
  if (!current) return;
  current.controller.abort();
  current.listeners.clear();
  current = null;
}
