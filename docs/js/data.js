import { BLOCKS, ELECTION_RESULTS, SMOOTHING_HALFLIFE_DAYS, blocMembers } from "./config.js";
import { fetchJson } from "./shared.js";

const MS_PER_DAY = 86400000;
const LN2 = Math.LN2;

/**
 * Load polling data from the committed JSON file.
 * Returns { data: [{date: Date, cdu: number, ...}, ...], updated: string }
 *
 * `date` is a date-only string in the JSON, so each Date is UTC midnight of
 * that calendar day: format it with `{ utc: true }` (format.js).
 */
export async function loadPollingData() {
  const json = await fetchJson("data/polling.json");
  // Checked before mapping, so a missing or null `data` key reaches the reader
  // as this message rather than a raw TypeError from `.map`.
  if (!Array.isArray(json?.data) || json.data.length === 0) {
    throw new Error("Polling dataset is empty");
  }
  const data = json.data.map((row) => ({
    ...row,
    date: new Date(row.date),
  }));
  return { data, updated: json.updated };
}

/**
 * Compute an exponentially weighted moving average (EWMA).
 * Recent polls carry more weight; a poll from `halflifeDays` ago gets half
 * the weight of today's. α = 1 - exp(-ln(2) * Δt / halflife).
 *
 * A null (or any non-finite) value is a missing reading, not a zero: its slot
 * stays null, and the average carries over the gap, with Δt for the next real
 * reading measured from the last real one. The series is seeded by its first
 * real reading. Series without gaps come out exactly as before.
 */
export function computeRollingAverage(dates, values, halflifeDays = SMOOTHING_HALFLIFE_DAYS) {
  const result = new Array(values.length).fill(null);
  let prev = null; // index of the last real reading
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) continue;
    if (prev === null) {
      result[i] = values[i];
    } else {
      const dtDays = (dates[i].getTime() - dates[prev].getTime()) / MS_PER_DAY;
      const alpha = 1 - Math.exp(-LN2 * dtDays / halflifeDays);
      result[i] = alpha * values[i] + (1 - alpha) * result[prev];
    }
    prev = i;
  }
  return result;
}

/**
 * Compute block aggregates (right, left, other) for each data point.
 * Returns the data array with added block properties.
 */
export function computeBlocks(data) {
  const members = Object.keys(BLOCKS).map((block) => [block, blocMembers(block)]);

  return data.map((row) => {
    const extended = { ...row };
    for (const [block, parties] of members) {
      extended[block] = parties.reduce((sum, party) => sum + (row[party] || 0), 0);
    }
    return extended;
  });
}

/**
 * Official share for one table column at one election, or null when there is
 * nothing official to show — the date has no ELECTION_RESULTS entry yet, or
 * the party did not stand. Party columns are a direct ELECTION_RESULTS lookup
 * at stored precision. Bloc columns sum their member parties (membership from
 * PARTY_CONFIG.block, matching computeBlocks), each named bloc rounded to the
 * table's one decimal — summing one-decimal components manufactures false
 * precision (1990's left would print 40.95) — and "other" is the remainder to
 * 100 of the ROUNDED named blocs, so unlisted small parties are never dropped
 * and every bloc row sums to exactly 100.
 *
 * @param {string} key  a PARTY_CONFIG key, a BLOCKS key, or "lead"
 * @param {string} dateStr  an ELECTION_DATES entry
 * @returns {number|null}
 */
export function officialValue(key, dateStr) {
  const results = ELECTION_RESULTS[dateStr];
  if (!results) return null;
  if (key in BLOCKS || key === "lead") {
    const round1 = (value) => Math.round(value * 10) / 10;
    const blocTotal = (block) =>
      round1(
        blocMembers(block).reduce(
          (sum, party) => (Number.isFinite(results[party]) ? sum + results[party] : sum),
          0
        )
      );
    // The lead is the difference of the ROUNDED bloc totals, so it always
    // equals what the blocs table's Left and Right columns subtract to.
    if (key === "lead") return round1(blocTotal("left") - blocTotal("right"));
    const named = Object.keys(BLOCKS).filter((block) => block !== "other");
    if (key === "other") return round1(named.reduce((rest, block) => rest - blocTotal(block), 100));
    return blocTotal(key);
  }
  return Number.isFinite(results[key]) ? results[key] : null;
}
