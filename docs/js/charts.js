// Federal polling charts — the three Plotly figures on index.html: the
// left-minus-right lead, the three blocs, and the major parties.
//
// Chart titles, sources and notes live in the page's <figcaption class="panel-head">,
// not inside Plotly: HTML text is selectable, translatable and readable by
// assistive tech, and it keeps the plot's top margin down to a hairline.
// This module therefore only draws marks, axes, the legend and the labels that
// have to sit in plot coordinates.

import {
  PARTY_CONFIG,
  MAJOR_PARTIES,
  BLOCKS,
  BLOC_COLORS,
  ELECTION_DATES,
  Y_AXIS_HEADROOM,
} from "./config.js";
import { computeRollingAverage } from "./data.js";
import {
  CHART_FONT,
  CHROME_ALPHA,
  BLOC_TEXT_COLORS,
  FALLBACK_CONTAINER_HEIGHT_PX,
  boneAlpha,
  chartTheme,
  plotlyConfig,
  isMobileViewport,
  isTouchLayout,
  lineWidth,
  layoutEndLabels,
  buildEndLabelAnnotations,
  measureRightMargin,
  ensurePlotly,
} from "./shared.js";
import { MINUS, formatDateShort, formatSigned, isLevel } from "./format.js";

// The tables moved to chart-table.js; re-exported so main.js keeps one import.
export { renderChartTable } from "./chart-table.js";

// Election rules and their year labels are chrome, not data: bone ink, dotted
// so they read as event references and can never be mistaken for the solid
// hairline grid. The opacity is folded into the colour so the shape needs no
// `opacity` of its own (a shape-level opacity also fades the crosshair spike
// drawn over it). CHROME_ALPHA (shared.js) keeps the ordering against the spike.
const MARKER_LINE_COLOR = boneAlpha(CHROME_ALPHA.rule);
const MARKER_LABEL_COLOR = boneAlpha(CHROME_ALPHA.label);

// The lead chart's zero line is the axis the whole figure is read against, so
// it is drawn heavier and brighter than the hairline grid.
const ZERO_LINE_COLOR = boneAlpha(CHROME_ALPHA.zero);

/** Gridline step of the lead chart's y-axis, in percentage points. */
const LEAD_TICK_STEP = 10;

/**
 * Colour for a lead that rounds to 0.0 ("Level"): achromatic, because neither
 * bloc leads and colour may only ever encode data.
 */
const LEVEL_COLOR = boneAlpha(CHROME_ALPHA.label);

/** Bloc colour for a lead, judged on the value as displayed (one decimal). */
function leadColor(value) {
  if (isLevel(value)) return LEVEL_COLOR;
  return value > 0 ? BLOC_COLORS.left : BLOC_COLORS.right;
}

/**
 * Text colour for the lead's end label: leadColor's polarity in the bloc text
 * tints, because BLOC_COLORS itself is too dark to read as text on the surface.
 */
function leadTextColor(value) {
  if (isLevel(value)) return LEVEL_COLOR;
  return value > 0 ? BLOC_TEXT_COLORS.left : BLOC_TEXT_COLORS.right;
}

/**
 * Plotly x values for a run of poll dates: zone-less ISO strings
 * ("2026-12-10T00:00:00.000"). Plotly treats a Date object AND a bare number
 * as local time, shifting every poll (UTC midnight) to the previous evening
 * west of Greenwich — the hover header would name the wrong day. A date string
 * carries no zone and is plotted as the wall-clock time it spells, which for
 * these UTC dates is the calendar day the poll was published.
 */
const toPlotlyDates = (dates) => dates.map((date) => date.toISOString().slice(0, 23));

/** Minimum vertical gap between two end-of-line labels, in pixels. */
const END_LABEL_GAP_PX = 14;

/** Vertical drop of the election-year labels below the x-axis, in pixels. */
const ELECTION_LABEL_SHIFT_PX = -20;

/**
 * Room reserved under the axis for the tick row (rotated -45° on mobile) plus,
 * on desktop, the election-year labels. The horizontal legend starts
 * immediately below it.
 */
const underAxisPx = (isMobile) => (isMobile ? 52 : 44);

/**
 * Per-container state the legend-sync handler reads, refreshed on every render.
 *
 * The handler is bound once per chart div (Plotly.react keeps the node, so
 * re-binding would stack generations), but everything it needs — the entries,
 * the election markers, the current plot geometry — changes on resize. Keeping
 * it here rather than in the handler's closure means a click after a resize
 * still recomputes against the layout actually on screen.
 *
 * @type {WeakMap<HTMLElement, {entries: object[], base: object[], rebuild: Function}>}
 */
const endLabelSync = new WeakMap();

/**
 * Rebuild a chart's gutter labels from the series actually drawn. Hiding a
 * series from the legend must take its label and leader with it, or the plot
 * keeps labelling a line that is no longer drawn. relayout only writes
 * annotations, so it emits plotly_relayout and never re-enters the restyle
 * handler that calls this.
 */
function syncEndLabels(gd) {
  const state = endLabelSync.get(gd);
  if (!state) return;
  const visible = state.entries.filter((_, i) => gd.data?.[i]?.visible !== "legendonly");
  ensurePlotly().relayout(gd, { annotations: [...state.base, ...state.rebuild(visible)] });
}

/**
 * Vertical rules at every federal election, plus the year labels.
 *
 * The rules sit `layer: "below"` so the trend lines always cross in front of
 * them, and the labels hang *under* the x-axis rather than crowding the top of
 * the plot where the lines actually are.
 */
function buildElectionMarkers(isMobile) {
  const shapes = ELECTION_DATES.map((dateStr) => ({
    type: "line",
    layer: "below",
    x0: dateStr,
    x1: dateStr,
    y0: 0,
    y1: 1,
    yref: "paper",
    line: { color: MARKER_LINE_COLOR, width: 1, dash: "dot" },
  }));

  // Rules stay for every election; labels are desktop-only — at phone widths
  // even a thinned-out set collides with itself and the rotated tick row.
  const annotations = isMobile
    ? []
    : ELECTION_DATES.map((dateStr) => ({
        x: dateStr,
        y: 0,
        yref: "paper",
        yanchor: "top",
        yshift: ELECTION_LABEL_SHIFT_PX,
        xanchor: "center",
        text: dateStr.slice(0, 4),
        showarrow: false,
        font: { family: CHART_FONT, size: 10, color: MARKER_LABEL_COLOR },
      }));

  return { shapes, annotations };
}

/**
 * Layout shared by all three figures. No title and no source annotation — the panel
 * head above the plot carries both.
 */
function baseLayout(isMobile, touch, margin, legendY) {
  const theme = chartTheme(isMobile, touch);
  return {
    ...theme,
    margin,
    xaxis: {
      ...theme.xaxis,
      // Explicit rather than inferred from the x strings (toPlotlyDates).
      type: "date",
      dtick: isMobile ? "M48" : "M24",
      tickformat: "%Y",
      // The ticks only need the year, but there are ~15 readings a year: the
      // hover header has to name the day.
      hoverformat: "%-d %b %Y",
      tickangle: isMobile ? -45 : 0,
    },
    // The legend is the primary key on both viewports; end-of-line labels are a
    // desktop-only convenience on top of it, never the only way to read a line.
    showlegend: true,
    legend: {
      orientation: "h",
      x: 0,
      xanchor: "left",
      y: legendY,
      yanchor: "top",
      bgcolor: "rgba(0,0,0,0)",
      font: { family: CHART_FONT, size: isMobile ? 10 : 11 },
    },
    annotations: [],
  };
}

/**
 * Build the layout, place the markers and end labels, then render.
 * Common tail for all three charts; the lead chart passes `yRange`, `yaxis`
 * and `legend` overrides for its diverging, zero-centred axis.
 *
 * @param {object} spec
 * @param {string} spec.containerId
 * @param {object[]} spec.traces            Plotly traces
 * @param {Date[]} spec.dates
 * @param {{text: string, color: string, yValue: number|null}[]} spec.endLabelEntries
 *   short labels (config `.short`) for the right-hand gutter, index-aligned with
 *   `traces` where legend toggling is on; a null `yValue` (a line that stops
 *   before the last reading) keeps its slot but gets no label
 * @param {number} [spec.maxVal]            largest value in the underlying data;
 *   sets a zero-based axis of [0, maxVal + Y_AXIS_HEADROOM]
 * @param {[number, number]} [spec.yRange]  explicit [min, max] axis range, for a
 *   diverging axis; takes precedence over `maxVal`
 * @param {object} [spec.yaxis]             y-axis overrides (ticks, zero line)
 * @param {object} [spec.legend]            legend overrides
 */
function finalizeChart({
  containerId,
  traces,
  dates,
  endLabelEntries,
  maxVal,
  yRange,
  yaxis = {},
  legend = {},
}) {
  const Plotly = ensurePlotly();
  const isMobile = isMobileViewport();
  const touch = isTouchLayout();
  const container = document.getElementById(containerId);

  // Only a line that reaches the last reading earns a gutter label: one pinned
  // to the right-hand edge would read as a current value.
  const labelled = (entries) => entries.filter((entry) => Number.isFinite(entry.yValue));

  // The right gutter is measured from the labels that will go in it, so a long
  // one widens the margin instead of getting clipped by a hardcoded value.
  const margin = isMobile
    ? { l: 44, r: 16, t: 16, b: 140 }
    : { l: 60, r: measureRightMargin(labelled(endLabelEntries)), t: 16, b: 92 };

  const containerHeight = (container && container.clientHeight) || FALLBACK_CONTAINER_HEIGHT_PX;
  // The plotting area is the container minus the two vertical margins: this is
  // the pixel height the label engine needs to keep gaps in real pixels.
  const plotHeightPx = Math.max(120, containerHeight - margin.t - margin.b);
  const [axisBottom, axisTop] = yRange || [0, maxVal + Y_AXIS_HEADROOM];
  const axisSpan = axisTop - axisBottom;
  const pxPerUnit = axisSpan > 0 ? plotHeightPx / axisSpan : 0;

  const layout = baseLayout(isMobile, touch, margin, -(underAxisPx(isMobile) / plotHeightPx));
  layout.yaxis = { ...layout.yaxis, ...yaxis, range: [axisBottom, axisTop] };
  layout.legend = { ...layout.legend, ...legend };
  layout.xaxis.range = toPlotlyDates([dates[0], dates[dates.length - 1]]);
  // A resize re-renders with fresh trace objects; a stable uirevision tells
  // Plotly.react to keep what the reader changed (legend-hidden series, a
  // zoom) instead of resetting it.
  layout.uirevision = containerId;

  const markers = buildElectionMarkers(isMobile);
  layout.shapes = markers.shapes;

  // No right-hand gutter on mobile, so no end labels there — the legend carries it.
  const endLabelsFor = (entries) => {
    const shown = labelled(entries);
    if (isMobile || !shown.length) return [];
    return buildEndLabelAnnotations(
      layoutEndLabels(shown, {
        plotHeightPx,
        yMax: axisTop,
        yMin: axisBottom,
        minGapPx: END_LABEL_GAP_PX,
      }),
      { pxPerUnit }
    );
  };

  layout.annotations = [...markers.annotations, ...endLabelsFor(endLabelEntries)];

  Plotly.react(containerId, traces, layout, plotlyConfig(touch)).then((gd) => {
    if (!gd) return;
    endLabelSync.set(gd, {
      // Index-aligned with `traces` for the blocs and parties charts: both are
      // pushed in the same loop pass. The lead chart breaks that alignment
      // (five traces, one label) and so disables legend toggling, which is
      // the only thing that fires the restyle handler below.
      entries: endLabelEntries,
      base: markers.annotations,
      rebuild: endLabelsFor,
    });

    // uirevision kept a legend-hidden series hidden across this re-render,
    // but the annotations above were built from every entry; drop its label.
    // Skipped otherwise, so a first render costs no extra relayout.
    if (gd.data.some((trace) => trace.visible === "legendonly")) syncEndLabels(gd);

    if (gd.dataset.endLabelSync) return;
    gd.dataset.endLabelSync = "true";
    gd.on("plotly_restyle", () => syncEndLabels(gd));
  });
}

/**
 * Render the major-parties chart.
 *
 * @returns {{dates: Date[], series: {key: string, label: string, short: string,
 *   color: string, values: (number|null)[]}[]}} the smoothed series, for the
 *   data table; null outside a party's polled span
 */
export function renderPartiesChart(containerId, data) {
  const isMobile = isMobileViewport();
  const dates = data.map((d) => d.date);
  const x = toPlotlyDates(dates);
  const traces = [];
  const series = [];
  const endLabelEntries = [];

  for (const partyKey of MAJOR_PARTIES) {
    const info = PARTY_CONFIG[partyKey];
    // The JSON stores a party that was not reported as 0 — fetch_data.py
    // coerces a blank workbook cell to 0, and an established party never
    // projects at exactly 0.0%. So every 0 is a missing reading: leading and
    // trailing runs mean "not yet founded" / "no longer reported", and interior
    // runs mean FGW folded the party into Sonstige for a while (FDP from
    // 2025-10-24 to 2026-03-27). The line breaks there, and the EWMA carries
    // over the gap instead of being dragged towards 0.
    const values = data.map((d) => (d[partyKey] > 0 ? d[partyKey] : null));
    const first = values.findIndex((v) => v !== null);
    if (first === -1) continue;
    const last = values.length - 1 - [...values].reverse().findIndex((v) => v !== null);
    const smoothed = computeRollingAverage(dates, values);
    const color = info.lineColor || info.color;

    // The unified hover takes each trace's nearest drawn point within
    // `hoverdistance` pixels, which on a 50-year axis can be a year or more
    // past where the line stops. Dating the endpoints of every drawn run keeps
    // that row from reading as a value under someone else's date.
    const fmt = (i) => formatDateShort(dates[i], { utc: true });
    const note = dates.map(() => "");
    if (first > 0) note[first] = ` (first polled ${fmt(first)})`;
    if (last < dates.length - 1) note[last] = ` (last polled ${fmt(last)})`;
    for (let i = first + 1; i <= last; i++) {
      if (values[i] !== null && values[i - 1] === null) {
        let gapStart = i - 1;
        while (values[gapStart - 1] === null) gapStart--;
        const span = gapStart === i - 1 ? fmt(gapStart) : `${fmt(gapStart)}–${fmt(i - 1)}`;
        note[gapStart - 1] = ` (not reported ${span})`;
        note[i] = ` (reported again ${fmt(i)})`;
      }
    }

    traces.push({
      x,
      y: smoothed,
      customdata: note,
      mode: "lines",
      line: { color, width: lineWidth(isMobile) },
      name: info.label,
      hovertemplate: `${info.label}: %{y:.1f}%%{customdata}<extra></extra>`,
    });
    series.push({ key: partyKey, label: info.label, short: info.short, color, values: smoothed });
    // Always pushed, to stay index-aligned with `traces`; a party that is no
    // longer polled gets a null value and therefore no gutter label.
    endLabelEntries.push({
      text: info.short,
      color,
      yValue: last === data.length - 1 ? smoothed[last] : null,
    });
  }

  const maxVal = Math.max(
    ...data.map((d) => Math.max(...MAJOR_PARTIES.map((p) => d[p] || 0)))
  );

  finalizeChart({ containerId, traces, dates, endLabelEntries, maxVal });
  return { dates, series };
}

/**
 * Render the political-blocs chart.
 *
 * @returns {{dates: Date[], series: {key: string, label: string, short: string,
 *   color: string, values: number[]}[]}} the smoothed series, for the data table
 */
export function renderBlocksChart(containerId, data) {
  const isMobile = isMobileViewport();
  const dates = data.map((d) => d.date);
  const x = toPlotlyDates(dates);
  const traces = [];
  const series = [];
  const endLabelEntries = [];

  for (const [blockKey, blockInfo] of Object.entries(BLOCKS)) {
    const values = data.map((d) => d[blockKey] || 0);
    const smoothed = computeRollingAverage(dates, values);
    // The config label is line-broken for a vertical legend; a horizontal one
    // (and a hover row) wants it on one line.
    const label = blockInfo.label.replace(/<br>/g, " ");

    traces.push({
      x,
      y: smoothed,
      mode: "lines",
      line: { color: blockInfo.color, width: lineWidth(isMobile) },
      fill: "tozeroy",
      fillcolor: blockInfo.color + "14",
      name: label,
      hovertemplate: `${label}: %{y:.1f}%<extra></extra>`,
    });
    series.push({
      key: blockKey,
      label,
      short: blockInfo.short,
      color: blockInfo.color,
      values: smoothed,
    });
    endLabelEntries.push({
      text: blockInfo.short,
      // Text tint, not the line colour: the bloc hues fail contrast as text.
      color: BLOC_TEXT_COLORS[blockKey === "other" ? "neutral" : blockKey],
      yValue: smoothed[smoothed.length - 1],
    });
  }

  const maxVal = Math.max(
    ...data.map((d) => Math.max(...Object.keys(BLOCKS).map((b) => d[b] || 0)))
  );

  finalizeChart({ containerId, traces, dates, endLabelEntries, maxVal });
  return { dates, series };
}

/** Compact reading of a lead for the right-hand end label: "Right +13.2". */
function describeLead(value) {
  const text = Math.abs(value).toFixed(1);
  if (text === "0.0") return "Level";
  return `${value > 0 ? "Left" : "Right"} +${text}`;
}

/**
 * Split a signed series into its above-zero and below-zero halves, inserting
 * an interpolated point at every zero crossing so each half's line and fill
 * meet the axis exactly where the lead changes hands (rather than jumping
 * across it between two readings). Off-side readings become `null` gaps.
 *
 * @param {Date[]} dates
 * @param {number[]} values
 * @returns {{x: Date[], pos: (number|null)[], neg: (number|null)[]}}
 *   `x` stays Date[] for the arithmetic; callers convert with toPlotlyDates
 */
function splitAtZero(dates, values) {
  const x = [];
  const pos = [];
  const neg = [];
  const push = (date, value) => {
    x.push(date);
    pos.push(value >= 0 ? value : null);
    neg.push(value <= 0 ? value : null);
  };

  for (let i = 0; i < values.length; i++) {
    if (i > 0) {
      const a = values[i - 1];
      const b = values[i];
      if ((a > 0 && b < 0) || (a < 0 && b > 0)) {
        const t0 = dates[i - 1].getTime();
        const t1 = dates[i].getTime();
        push(new Date(t0 + (t1 - t0) * (a / (a - b))), 0);
      }
    }
    push(dates[i], values[i]);
  }
  return { x, pos, neg };
}

/**
 * Render the lead chart: smoothed left bloc minus smoothed right bloc, in
 * percentage points. Positive means the left bloc leads — the same sign
 * convention as the state-polling page's `diff` — and is drawn in the left
 * bloc's red above the zero line; negative is the right bloc's blue below it.
 *
 * The EWMA is linear, so smoothing each bloc and subtracting is identical to
 * smoothing the raw difference; subtracting the already-smoothed bloc series
 * guarantees this chart and the blocs chart below it can never disagree.
 *
 * @returns {{dates: Date[], series: {key: string, label: string, short: string,
 *   color: string, values: number[], signed: boolean}[]}} for the data table
 */
export function renderLeadChart(containerId, data) {
  const isMobile = isMobileViewport();
  const dates = data.map((d) => d.date);
  const left = computeRollingAverage(dates, data.map((d) => d.left || 0));
  const right = computeRollingAverage(dates, data.map((d) => d.right || 0));
  const lead = left.map((value, i) => value - right[i]);

  const split = splitAtZero(dates, lead);
  const x = toPlotlyDates(split.x);
  const { pos, neg } = split;
  const width = lineWidth(isMobile);
  const sides = [
    // The right bloc's navy is far darker than the left's red, so it needs a
    // heavier wash to read as the same weight of fill on the ink surface.
    { name: "Left ahead", y: pos, color: BLOC_COLORS.left, fillAlpha: "33" },
    { name: "Right ahead", y: neg, color: BLOC_COLORS.right, fillAlpha: "59" },
  ];

  // Each side is two traces. The fill is drawn from a gap-free series clamped
  // at zero (off-side readings sit on the axis, so they enclose no area):
  // Plotly does not reliably fill every segment of a trace broken by nulls.
  // The line is drawn from the gapped series, so it never runs along the zero
  // axis while the other bloc leads.
  const traces = sides.flatMap((side) => [
    {
      x,
      y: side.y.map((v) => v ?? 0),
      mode: "lines",
      line: { width: 0, color: side.color },
      fill: "tozeroy",
      fillcolor: side.color + side.fillAlpha,
      legendgroup: side.name,
      showlegend: false,
      hoverinfo: "skip",
    },
    {
      x,
      y: side.y,
      mode: "lines",
      line: { color: side.color, width },
      connectgaps: false,
      name: side.name,
      legendgroup: side.name,
      // The coloured halves are split at zero and padded with crossing
      // points, so they would hover inconsistently; the single trace below
      // carries the hover row for every reading instead.
      hoverinfo: "skip",
    },
  ]);
  traces.push({
    x: toPlotlyDates(dates),
    y: lead,
    customdata: lead.map((value) => {
      const text = Math.abs(value).toFixed(1);
      if (text === "0.0") return "Level";
      return `${value > 0 ? "Left" : "Right"} ahead by ${text} pp`;
    }),
    // A marker per reading rather than a zero-width line: the unified hover
    // row takes its swatch from the marker, so each row gets the colour of the
    // bloc that leads at that date instead of a blank slot. The markers are
    // narrower than the same-coloured line they sit on, so they vanish into
    // the stroke (any larger and the line reads as beaded).
    mode: "markers",
    marker: { size: 2, color: lead.map(leadColor) },
    showlegend: false,
    name: "Lead",
    hovertemplate: "%{customdata}<extra></extra>",
  });

  // Symmetric about zero so either bloc's lead is drawn at the same scale —
  // a 10-point left lead and a 10-point right lead must look equally large.
  const maxAbs = Math.max(...lead.map((v) => Math.abs(v)));
  const bound = Math.max(
    LEAD_TICK_STEP,
    Math.ceil((maxAbs + Y_AXIS_HEADROOM / 2) / (LEAD_TICK_STEP / 2)) * (LEAD_TICK_STEP / 2)
  );
  const tickvals = [];
  for (let v = -Math.floor(bound / LEAD_TICK_STEP) * LEAD_TICK_STEP; v <= bound; v += LEAD_TICK_STEP) {
    tickvals.push(v);
  }

  const latest = lead[lead.length - 1];
  const endLabelEntries = [
    {
      text: describeLead(latest),
      color: leadTextColor(latest),
      yValue: latest,
    },
  ];

  finalizeChart({
    containerId,
    traces,
    dates,
    endLabelEntries,
    yRange: [-bound, bound],
    yaxis: {
      rangemode: "normal",
      ticksuffix: "",
      tickmode: "array",
      tickvals,
      ticktext: tickvals.map((v) => formatSigned(v, { digits: 0 })),
      zeroline: true,
      zerolinecolor: ZERO_LINE_COLOR,
      zerolinewidth: 1.5,
    },
    // The two legend entries are halves of one series: hiding one would leave
    // a chart that silently drops every period the other bloc led.
    legend: { itemclick: false, itemdoubleclick: false },
  });

  return {
    dates,
    series: [
      {
        key: "lead",
        label: "Left minus right",
        short: `Left ${MINUS} Right`,
        color: BLOC_COLORS.left,
        values: lead,
        signed: true,
      },
    ],
  };
}
