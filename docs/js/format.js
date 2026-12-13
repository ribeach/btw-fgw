// Display formatters shared by all three pages.
//
// Pure string functions: no DOM, no Plotly, no escaping. Every page renders
// the same quantities (signed leads, poll dates, update stamps), and each used
// to carry its own copy of the rules — a hyphen here and a typographic minus
// there, a "+0.0" on one page and an unsigned "0.0" on the next. One home keeps
// them in step. Callers that write into innerHTML escape at the call site with
// `escapeHtml`, so the formatters stay usable with textContent too.

/** Typographic minus sign: a hyphen reads as a dash, not a negative number. */
export const MINUS = "−";

/** Matches a date-only ISO string ("2026-12-10"), which names a calendar day. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const SHORT_DATE = { day: "numeric", month: "short", year: "numeric" };
const LONG_DATE = { year: "numeric", month: "long", day: "numeric" };

/** Escape the five HTML-significant characters for safe use in innerHTML. */
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  }[ch]));
}

/**
 * True when a value reads as zero at the displayed precision ("0.0" at one
 * decimal). Neither bloc leads at that point, so callers render it achromatic
 * and unsigned rather than tinting it for whichever side the noise fell on.
 */
export function isLevel(value, digits = 1) {
  return Number.isFinite(value) && Number(Math.abs(value).toFixed(digits)) === 0;
}

/**
 * Signed reading: "+4.2", "−13.2", and an unsigned "0.0" for anything that
 * rounds to zero (a signed zero would claim a lead nobody has).
 *
 * @param {number} value
 * @param {object} [opts]
 * @param {number} [opts.digits=1]   decimals; 0 gives whole-number axis ticks
 * @param {string} [opts.suffix=""]  unit appended to every reading, e.g. "pp"
 * @param {string} [opts.missing="—"] returned for a non-finite value; pages keep
 *   their own glyph (the state and demographics pages use an en dash)
 */
export function formatSigned(value, { digits = 1, suffix = "", missing = "—" } = {}) {
  if (!Number.isFinite(value)) return missing;
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text + suffix;
  return (value > 0 ? "+" : MINUS) + text + suffix;
}

/**
 * A valid Date from a Date or a parseable string, else null. Lets callers tell
 * "nothing to show" apart from a formatted date without re-parsing.
 */
export function toDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Shared body of the two date formatters.
 *
 * Time zone is the one decision a caller has to get right. A date-only string
 * ("2026-12-10") is a calendar day, but `new Date()` parses it as UTC midnight,
 * so formatting it in local time shows the previous day anywhere west of UTC.
 * Such strings are therefore always formatted in UTC. A Date object cannot say
 * where it came from: pass `{ utc: true }` when it was built from a date-only
 * string (every poll date in the loaders is). Full timestamps such as the
 * datasets' `updated` field keep the default and read in the visitor's local
 * time, which is what "Data updated" means.
 *
 * Unparseable input comes back unchanged as a string (empty for null/undefined
 * or an invalid Date), so a garbled date still shows what the data said.
 */
function formatDate(value, options, utc) {
  const date = toDate(value);
  if (!date) return value instanceof Date || value == null ? "" : String(value);
  const asUtc = utc ?? (typeof value === "string" && DATE_ONLY.test(value));
  return date.toLocaleDateString("en-GB", asUtc ? { ...options, timeZone: "UTC" } : options);
}

/** "10 Dec 2026". See formatDate above for the `utc` rule. */
export function formatDateShort(value, { utc } = {}) {
  return formatDate(value, SHORT_DATE, utc);
}

/** "10 December 2026". See formatDate above for the `utc` rule. */
export function formatDateLong(value, { utc } = {}) {
  return formatDate(value, LONG_DATE, utc);
}
