import { loadStatePollingData } from "./state-polling-data.js";
import { renderMap, renderSegment, renderTable } from "./state-polling-charts.js";
import { renderSpectrum } from "./shell.js";
import { getStatusEls, showLoading, showStatus, showError, fetchText } from "./shared.js";
import { formatDateLong, toDate } from "./format.js";

/** Mean of a numeric field across the states, ignoring gaps. */
function meanOf(states, key) {
  const values = states.map((s) => s[key]).filter((v) => Number.isFinite(v));
  if (!values.length) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/**
 * Masthead spectrum. Deliberately the plain mean of the 16 states, not the
 * population-weighted summary the cards show: the bar reads "the average
 * state", and the caption says so.
 */
function renderStateSpectrum(states) {
  const left = meanOf(states, "left");
  const right = meanOf(states, "right");
  renderSpectrum(
    document.getElementById("spectrum"),
    document.getElementById("spectrum-readout"),
    {
      left,
      other: Math.max(0, 100 - left - right),
      right,
      caption: "Average across the 16 states",
    }
  );
}

async function init() {
  const { statusEl, errorEl } = getStatusEls();

  try {
    showLoading(statusEl, "Loading data…");

    const [data, svgText] = await Promise.all([
      loadStatePollingData(),
      fetchText("data/germany-states.svg"),
    ]);

    const tooltip = document.getElementById("map-tooltip");

    renderMap(document.getElementById("map-diff"), svgText, data.states, "diff", tooltip);
    renderMap(document.getElementById("map-change"), svgText, data.states, "change", tooltip);
    renderSegment(document.getElementById("segment-bar"), data.summary);
    renderTable(document.getElementById("table-container"), data.states, {
      footnoteEl: document.getElementById("table-footnote"),
      statusEl: document.getElementById("table-sort-status"),
    });
    renderStateSpectrum(data.states);

    // `updated` is a full timestamp, so it reads in the visitor's local time.
    showStatus(
      statusEl,
      toDate(data.updated) ? `Data updated: ${formatDateLong(data.updated)}` : "Data loaded"
    );
  } catch (err) {
    console.error(err);
    showError(statusEl, errorEl, `Failed to load state polling data: ${err.message}`, init);
  }
}

init();
