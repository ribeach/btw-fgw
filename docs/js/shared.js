// Shared frontend helpers — single source for chart theming, Plotly config,
// JSON fetching, the end-of-line label engine, and the status/error UX used
// across all three pages.

import { MOBILE_BREAKPOINT_PX } from "./config.js";

// --- Design tokens ---------------------------------------------------------
// Read once at module scope so the charts inherit the same palette as the
// chrome. Modules are deferred, so the stylesheet in <head> has already parsed
// by the time this runs; the fallbacks cover a missing or blocked stylesheet.

const ROOT_STYLE = getComputedStyle(document.documentElement);

function token(name, fallback) {
  const value = ROOT_STYLE.getPropertyValue(name).trim();
  return value || fallback;
}

/** Hex colour → rgba() string at the given alpha. Passes non-hex through. */
export function withAlpha(color, alpha) {
  const hex = /^#([0-9a-f]{6})$/i.exec(String(color));
  if (!hex) return color;
  const int = parseInt(hex[1], 16);
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
}

/** Chart typeface, shared by every Plotly layout. */
export const CHART_FONT = token("--font-ui", "'Inter', system-ui, sans-serif");

// The hex fallbacks matter beyond a missing stylesheet: withAlpha only parses
// 6-digit hex, so these tokens must stay hex for the alpha variants to work.
const BONE = token("--bone", "#F3F1EC");
const BONE_DIM = token("--bone-dim", "#A2A9B8");
const SURFACE = token("--surface", "#121826");
const RULE = token("--rule", "#232B3B");

/**
 * Opacities for achromatic chart chrome drawn in bone ink. The order is the
 * point: rule < zero < spike. Static chrome (election rules, the lead chart's
 * zero line) must stay below the interactive crosshair so the spike always
 * reads over it on hover. `label` is for chrome text, `hatch` for the state
 * maps' fallback hatching.
 */
export const CHROME_ALPHA = { rule: 0.32, zero: 0.40, spike: 0.45, hatch: 0.5, label: 0.55 };

/** Bone ink at the given alpha — the only way chart chrome gets translucency. */
export const boneAlpha = (alpha) => withAlpha(BONE, alpha);

/** The crosshair that tracks the cursor across a chart. */
export const SPIKE_COLOR = boneAlpha(CHROME_ALPHA.spike);

/**
 * Text-only tints of the bloc hues, for labels drawn on the dark surface where
 * BLOC_COLORS itself falls below 4.5:1. Same tokens as the state page's
 * .pos/.neg readouts, so polarity and hue never diverge; lines, fills and map
 * colours keep BLOC_COLORS (config.js). Keep the tokens 6-digit hex (withAlpha).
 */
export const BLOC_TEXT_COLORS = {
  left: token("--tint-left", "#F08A8A"),
  right: token("--tint-right", "#7FA8D0"),
  neutral: BONE_DIM,
};

// --- Viewport --------------------------------------------------------------

/**
 * Used when a chart container has not been laid out yet. Mirrors the chart
 * heights set in style.css.
 */
export const FALLBACK_CONTAINER_HEIGHT_PX = 450;

/** Narrow layout, evaluated at call time so a resize re-render picks it up. */
export function isMobileViewport() {
  return window.innerWidth <= MOBILE_BREAKPOINT_PX;
}

/**
 * Touch-first layout: a narrow viewport or a coarse pointer (tablets are wider
 * than the breakpoint but still scroll with a finger). Charts drop drag-zoom
 * and the mode bar here, see chartTheme and plotlyConfig.
 */
export function isTouchLayout() {
  return isMobileViewport() || window.matchMedia("(pointer: coarse)").matches;
}

/** Series stroke width, thinner on narrow screens. */
export function lineWidth(isMobile) {
  return isMobile ? 2.0 : 2.5;
}

// --- Plotly ----------------------------------------------------------------

/**
 * Common Plotly layout theme shared by the federal and demographics charts.
 * Page-specific layouts spread this and override only their own bits
 * (title, margins, xaxis dtick/tickformat/title, legend, source annotation).
 *
 * @param {boolean} isMobile  narrow layout: smaller type
 * @param {boolean} [touch=false]  touch layout (see isTouchLayout): disables
 *   drag-zoom and pins both axes. Plotly's drag handler calls preventDefault
 *   on every touchmove whenever a dragmode is set, so a vertical swipe that
 *   starts inside a chart would zoom instead of scrolling the page. Tap-to-hover
 *   still works without a dragmode.
 */
export function chartTheme(isMobile, touch = false) {
  const fixed = touch ? { fixedrange: true } : {};
  return {
    font: { family: CHART_FONT, color: BONE, size: isMobile ? 10 : 12 },
    plot_bgcolor: "rgba(0,0,0,0)",
    paper_bgcolor: "rgba(0,0,0,0)",
    hoverlabel: {
      bgcolor: SURFACE,
      bordercolor: RULE,
      font: { family: CHART_FONT, color: BONE, size: isMobile ? 10 : 13 },
      align: "left",
    },
    hovermode: "x unified",
    // Keep the unified hover reading the whole column, not the nearest point.
    hoverdistance: 40,
    spikedistance: -1,
    ...(touch ? { dragmode: false } : {}),
    xaxis: {
      gridcolor: RULE,
      showline: false,
      zeroline: false,
      tickfont: { color: BONE_DIM },
      showspikes: true,
      spikemode: "across",
      spikesnap: "cursor",
      spikethickness: 1,
      spikedash: "solid",
      spikecolor: SPIKE_COLOR,
      ...fixed,
    },
    yaxis: {
      ticksuffix: "%",
      gridcolor: RULE,
      showline: false,
      zeroline: false,
      rangemode: "tozero",
      tickfont: { color: BONE_DIM },
      ...fixed,
    },
  };
}

/**
 * Common Plotly config object shared by every chart mount.
 * The mode bar stays out of the way until the pointer enters the plot. On a
 * touch layout there is no hover to reveal it, so it would sit over the data
 * permanently; with drag-zoom off (chartTheme) it has nothing to offer there.
 *
 * @param {boolean} [touch=false]  touch layout (see isTouchLayout)
 */
export function plotlyConfig(touch = false) {
  return {
    responsive: true,
    displayModeBar: touch ? false : "hover",
    displaylogo: false,
    modeBarButtonsToRemove: [
      "lasso2d",
      "select2d",
      "autoScale2d",
      "zoomIn2d",
      "zoomOut2d",
      "toggleSpikelines",
      "hoverClosestCartesian",
      "hoverCompareCartesian",
    ],
  };
}

// --- End-of-line labels ----------------------------------------------------

/**
 * Place end-of-line labels so they never collide, working in pixels.
 *
 * Pixels rather than data units is the whole point: a 14px gap is 14px whether
 * the y-axis spans 5 points or 50, so the same call reads correctly on a tall
 * desktop plot and a short mobile one.
 *
 * Labels are sorted top-down (highest value first), cascaded downwards so each
 * consecutive pair is at least `minGapPx` apart, then pulled back up if the
 * cascade overflowed the plot, and finally clamped to the plot box.
 *
 * @param {{text: string, color: string, yValue: number}[]} entries
 * @param {object} opts
 * @param {number} opts.plotHeightPx  height of the plotting area, in pixels
 * @param {number} opts.yMax          data value at the top of the y-axis
 * @param {number} [opts.yMin=0]      data value at the bottom of the y-axis
 *   (non-zero for a diverging axis such as the federal lead chart)
 * @param {number} [opts.minGapPx=14] minimum vertical gap between two labels
 * @returns {{text: string, color: string, yValue: number, yPx: number, yPxData: number}[]}
 *   the input objects plus `yPx` (final label position, pixels from plot top)
 *   and `yPxData` (where the data point itself sits, pixels from plot top).
 */
export function layoutEndLabels(entries, { plotHeightPx, yMax, yMin = 0, minGapPx = 14 }) {
  const span = yMax - yMin;
  const scale = span > 0 ? plotHeightPx / span : 0;
  const laid = [...entries]
    .sort((a, b) => b.yValue - a.yValue)
    .map((entry) => {
      const yPxData = plotHeightPx - (entry.yValue - yMin) * scale;
      return { ...entry, yPxData, yPx: yPxData };
    });

  // Cascade downwards from the top label.
  for (let i = 1; i < laid.length; i++) {
    const floor = laid[i - 1].yPx + minGapPx;
    if (laid[i].yPx < floor) laid[i].yPx = floor;
  }

  // If that pushed the stack off the bottom, walk back up.
  for (let i = laid.length - 1; i >= 0; i--) {
    if (laid[i].yPx > plotHeightPx) laid[i].yPx = plotHeightPx;
    if (i > 0) {
      const ceiling = laid[i].yPx - minGapPx;
      if (laid[i - 1].yPx > ceiling) laid[i - 1].yPx = ceiling;
    }
  }

  for (const entry of laid) {
    entry.yPx = Math.min(Math.max(entry.yPx, 0), plotHeightPx);
  }

  return laid;
}

/**
 * Turn `layoutEndLabels` output into Plotly annotation objects.
 *
 * The annotation is anchored to the data point and its arrow tail is offset in
 * PIXELS (`ay`), which is why the layout pass works in pixels too — the old
 * data-unit `ay` maths drifted as soon as the y-range changed.
 *
 * @param {ReturnType<typeof layoutEndLabels>} laid
 * @param {{pxPerUnit: number}} opts  pixels per y-axis unit, used to locate the
 *   data point when an entry carries no `yPxData` (top label anchors the run).
 * @returns {object[]} Plotly annotations
 */
export function buildEndLabelAnnotations(laid, { pxPerUnit }) {
  if (!laid.length) return [];

  const anchorPx = Number.isFinite(laid[0].yPxData) ? laid[0].yPxData : laid[0].yPx;
  const anchorValue = laid[0].yValue;

  return laid.map((entry) => {
    const dataPx = Number.isFinite(entry.yPxData)
      ? entry.yPxData
      : anchorPx + (anchorValue - entry.yValue) * pxPerUnit;

    return {
      xref: "paper",
      x: 1,
      xanchor: "left",
      xshift: 6,
      y: entry.yValue,
      ax: 28,
      ay: entry.yPx - dataPx,
      text: entry.text,
      showarrow: true,
      font: { family: CHART_FONT, size: 11, weight: 700, color: entry.color },
      arrowwidth: 1,
      arrowhead: 0,
      arrowcolor: withAlpha(entry.color, 0.4),
      align: "left",
    };
  });
}

/**
 * Label for a series whose data stops before the right-hand edge of the plot.
 *
 * The gutter labels above are only honest for lines that actually reach the
 * last x value; a demographics bracket that was last reported in 1969 would be
 * read as a 2025 number if its label were pinned to the paper edge. This one is
 * anchored to the series' real endpoint instead, sits inside the plot area (so
 * it needs no gutter) and carries no leader — the point it names is 6px away.
 *
 * @param {{text: string, color: string, yValue: number, xValue: *}} entry
 *   one end-label entry, including the x value its line ends at
 * @returns {object} a Plotly annotation
 */
export function inlineEndLabel(entry) {
  return {
    xref: "x",
    x: entry.xValue,
    xanchor: "left",
    xshift: 6,
    y: entry.yValue,
    yanchor: "middle",
    text: entry.text,
    showarrow: false,
    font: { family: CHART_FONT, size: 11, weight: 700, color: entry.color },
    align: "left",
  };
}

/**
 * Right-hand plot margin wide enough for the longest end label.
 *
 * The upper clamp has to clear the longest label any page actually produces —
 * a demographics short label runs to ~24 characters, i.e. past 200px.
 *
 * @param {{text: string}[]} entries
 * @returns {number} margin in pixels, between 90 and 240
 */
export function measureRightMargin(entries) {
  const maxTextChars = entries.reduce(
    (longest, entry) => Math.max(longest, String(entry.text ?? "").length),
    0
  );
  return Math.min(240, Math.max(90, 46 + maxTextChars * 6.9));
}

// --- Loading / error UX ----------------------------------------------------

/** Fetch a URL and assert a 2xx, so every loader fails with the same message. */
async function fetchOk(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to load ${url}: ${resp.status}`);
  return resp;
}

/**
 * Fetch and parse a JSON file. Single home for the fetch + ok-check + parse
 * pattern used by every data loader; shape checks stay with each loader.
 */
export async function fetchJson(url) {
  return (await fetchOk(url)).json();
}

/** Fetch a text asset (the state map SVG) with the same ok-check. */
export async function fetchText(url) {
  return (await fetchOk(url)).text();
}

/**
 * Grab the shared #status / #error elements present on every page.
 */
export function getStatusEls() {
  return {
    statusEl: document.getElementById("status"),
    errorEl: document.getElementById("error"),
  };
}

/**
 * Show the loading spinner with a label inside the status stamp.
 */
export function showLoading(statusEl, label = "Loading…") {
  if (!statusEl) return;
  statusEl.innerHTML = `<span class="spinner"></span> <span>${label}</span>`;
}

/**
 * Settle the status stamp on its success text. textContent, because the text
 * may carry a data-derived date.
 */
export function showStatus(statusEl, text) {
  if (!statusEl) return;
  const span = document.createElement("span");
  span.textContent = text;
  statusEl.replaceChildren(span);
  statusEl.classList.add("success");
}

/**
 * Empty and hide the error banner. Inline display rather than `hidden`:
 * style.css hides #error by default, so only an inline style can reveal it.
 */
export function hideError(errorEl) {
  document.body.classList.remove("load-failed");
  if (!errorEl) return;
  errorEl.replaceChildren();
  errorEl.style.display = "none";
}

/**
 * Clear the status stamp and reveal the error banner. Also sets .load-failed on
 * <body>, which releases the layout reservations (masthead spectrum band, state
 * segment bar and maps) that were holding space for data that is not coming;
 * hideError, which the retry runs first, clears it again.
 *
 * @param {HTMLElement|null} statusEl
 * @param {HTMLElement} errorEl
 * @param {string} message   what went wrong, in the interface's voice
 * @param {Function} [onRetry]  when given, renders a "Try again" button that
 *   hides the banner and then calls it, so pages pass their `init` directly
 */
export function showError(statusEl, errorEl, message, onRetry) {
  document.body.classList.add("load-failed");
  if (statusEl) {
    // The `:empty` rule hides the stamp, so clearing it removes the chrome too.
    statusEl.textContent = "";
    statusEl.classList.remove("success");
  }
  if (!errorEl) return;

  const text = document.createElement("p");
  text.textContent = message;
  errorEl.replaceChildren(text);

  if (typeof onRetry === "function") {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn-retry";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => {
      // The button is about to be removed; park focus on <main> (tabindex=-1
      // on every page) so keyboard and screen-reader users are not dropped
      // back to <body>.
      document.getElementById("main")?.focus();
      hideError(errorEl);
      onRetry();
    });
    errorEl.appendChild(retry);
  }

  errorEl.style.display = "block";
}

/**
 * Call `callback` when the viewport WIDTH changes. Mobile browsers fire resize
 * when the URL bar shows or hides on scroll; that only changes the height and
 * must not re-render every chart mid-scroll.
 *
 * @param {Function} callback
 * @param {number} [delayMs=0]  trailing debounce; 0 calls straight through
 *   (for callers that already debounce their own render)
 */
export function onWidthChange(callback, delayMs = 0) {
  let lastWidth = window.innerWidth;
  let timer;
  window.addEventListener("resize", () => {
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    if (delayMs <= 0) {
      callback();
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(callback, delayMs);
  });
}

/**
 * Assert the self-hosted Plotly bundle actually loaded, so a missing script
 * surfaces as a readable message instead of a bare ReferenceError.
 *
 * @returns {object} the global Plotly
 */
export function ensurePlotly() {
  if (typeof Plotly === "undefined") {
    throw new Error("The charting library failed to load. Reload the page to try again.");
  }
  return Plotly;
}
