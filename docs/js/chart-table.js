// "View the numbers" — the tabular counterpart under each federal chart, plus
// the two DOM helpers the demographics table shares with it.
//
// Kept apart from charts.js because none of this touches Plotly: a table needs
// only the {dates, series} a render function returns and the official results.

import { ELECTION_DATES } from "./config.js";
import { officialValue } from "./data.js";
import { formatSigned, formatDateShort } from "./format.js";

/**
 * One table cell. `scope` is set before `className` so the serialised markup
 * keeps the attribute order the tables have always had.
 *
 * @param {"th"|"td"} tag
 * @param {"col"|"row"|null} scope
 * @param {string} text
 * @param {string} [className]
 */
export function tableCell(tag, scope, text, className) {
  const el = document.createElement(tag);
  if (scope) el.scope = scope;
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

/** A <caption> for screen readers only: the panel head is the visible title. */
export function hiddenCaption(text) {
  const caption = document.createElement("caption");
  caption.className = "visually-hidden";
  caption.textContent = text || "";
  return caption;
}

/** Index of the last reading on or before `timestamp`; -1 when there is none. */
function indexAtOrBefore(dates, timestamp) {
  let found = -1;
  for (let i = 0; i < dates.length; i++) {
    if (dates[i].getTime() > timestamp) break;
    found = i;
  }
  return found;
}

/**
 * Table number formatting. Non-finite (party did not stand, no official
 * result for the date, or a party no longer polled) → em dash. Exact values
 * keep a genuine second decimal: BSW's 4.98% in 2025 must not round up to a
 * "5.0" that would imply the five-percent threshold was reached. Pass
 * `exact = false` for smoothed poll readings, which stay at the one decimal
 * the rest of the page uses.
 */
function formatShare(value, exact = true) {
  if (!Number.isFinite(value)) return "—";
  if (!exact) return value.toFixed(1);
  return Math.round(value * 100) % 10 === 0 ? value.toFixed(1) : value.toFixed(2);
}

/**
 * Fill a <table> with the tabular counterpart of a chart: one row per federal
 * election plus the latest reading, one column per series. Election rows carry
 * the official second-vote result (ELECTION_RESULTS) — not a poll reading —
 * while the latest row repeats the smoothed numbers the lines are drawn from.
 *
 * @param {HTMLTableElement|null} table
 * @param {{dates: Date[], series: object[]}} chart  a render function's return value
 * @param {string} captionText  visually-hidden caption; per-table, because the
 *   parties and blocs tables derive their election rows differently
 */
export function renderChartTable(table, { dates, series } = {}, captionText) {
  if (!table || !Array.isArray(dates) || !dates.length || !series || !series.length) return;

  const rows = [];
  for (const dateStr of ELECTION_DATES) {
    const index = indexAtOrBefore(dates, Date.parse(`${dateStr}T00:00:00Z`));
    if (index < 0) continue;
    rows.push({ label: `${dateStr.slice(0, 4)} election`, index, dateStr });
  }
  // The latest smoothed reading always gets its own row — even when the series
  // ends on (or before) an election day, the official result and the poll
  // average are different numbers and both belong in the table. Poll dates are
  // UTC midnight of a calendar day, hence `utc`.
  const latestIndex = dates.length - 1;
  rows.push({
    label: `Latest · ${formatDateShort(dates[latestIndex], { utc: true })}`,
    index: latestIndex,
  });

  const headRow = document.createElement("tr");
  headRow.appendChild(tableCell("th", "col", "Reading"));
  for (const s of series) headRow.appendChild(tableCell("th", "col", s.short));
  const thead = document.createElement("thead");
  thead.appendChild(headRow);

  const tbody = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    tr.appendChild(tableCell("th", "row", row.label));
    for (const s of series) {
      // Election rows show the stored official result (two decimals preserved
      // where significant); the latest row is a smoothed poll estimate, null
      // for a party that has dropped out of the polls.
      const value = row.dateStr ? officialValue(s.key, row.dateStr) : s.values[row.index];
      const text = s.signed
        ? formatSigned(value)
        : formatShare(value, Boolean(row.dateStr));
      tr.appendChild(tableCell("td", null, text, "tnum"));
    }
    tbody.appendChild(tr);
  }

  table.replaceChildren(hiddenCaption(captionText), thead, tbody);
}
