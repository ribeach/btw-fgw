/**
 * Load and parse state polling data from the committed JSON file.
 */
import { fetchJson } from "./shared.js";

/** Bundesländer the pipeline asserts it writes. */
const EXPECTED_STATES = 16;

export async function loadStatePollingData() {
  const json = await fetchJson("data/state-polling.json");
  // An empty list would draw two all-neutral maps and an empty table that look
  // like valid data, so it is an error rather than a render.
  if (!Array.isArray(json?.states) || json.states.length === 0) {
    throw new Error("State polling dataset is empty");
  }
  // A short list still renders (the missing states stay unfilled), so warn
  // rather than throw: a partial map beats an error banner.
  if (json.states.length !== EXPECTED_STATES) {
    console.warn(
      `state-polling.json: expected ${EXPECTED_STATES} states, got ${json.states.length}.`
    );
  }
  return json;
}
