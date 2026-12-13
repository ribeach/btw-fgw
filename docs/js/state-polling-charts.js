import {
  COLOR_RIGHT,
  COLOR_NEUTRAL,
  COLOR_LEFT,
  COLOR_SCALE_MAX_DIFF,
  COLOR_SCALE_MAX_CHANGE,
  COLOR_SCALE_POWER,
  WEST_STATES,
  EAST_STATES,
  stateName,
} from "./state-polling-config.js";
import { BLOCKS } from "./config.js";
import { boneAlpha, CHROME_ALPHA } from "./shared.js";
import { escapeHtml, formatDateShort, formatSigned, isLevel, MINUS } from "./format.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** This page's missing-value glyph (the federal page uses an em dash). */
const MISSING = "–";

/** Shown wherever a state's numbers come from the last election, not a poll. */
const FALLBACK_NOTE = "No current survey — showing the last state election result";

/** Discrete steps in a map legend. Odd, so one swatch lands exactly on zero. */
const LEGEND_SWATCHES = 9;

/**
 * Interpolate between two hex colors.
 * t in [0,1], returns hex string.
 */
function lerpColor(hex1, hex2, t) {
  const r1 = parseInt(hex1.slice(1, 3), 16);
  const g1 = parseInt(hex1.slice(3, 5), 16);
  const b1 = parseInt(hex1.slice(5, 7), 16);
  const r2 = parseInt(hex2.slice(1, 3), 16);
  const g2 = parseInt(hex2.slice(3, 5), 16);
  const b2 = parseInt(hex2.slice(5, 7), 16);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/**
 * Map a value to a colour on the diverging scale.
 *
 * Negative (right bloc leads) → blue, zero → neutral slate, positive (left bloc
 * leads) → red, matching the bloc colours used on the federal page.
 *
 * @param {number} value  the value in percentage points
 * @param {number} max    the value that saturates the scale — pass the domain of
 *   the map being drawn, since the two maps measure different quantities
 */
export function diffToColor(value, max = COLOR_SCALE_MAX_DIFF) {
  if (!Number.isFinite(value)) return COLOR_NEUTRAL;
  const clamped = Math.max(-max, Math.min(max, value));
  const t = Math.pow(Math.abs(clamped) / max, COLOR_SCALE_POWER);
  return lerpColor(COLOR_NEUTRAL, clamped < 0 ? COLOR_RIGHT : COLOR_LEFT, t);
}

/** Colour-scale domain for a map, in percentage points. */
function scaleMax(valueKey) {
  return valueKey === "change" ? COLOR_SCALE_MAX_CHANGE : COLOR_SCALE_MAX_DIFF;
}

function formatDiff(v) {
  return formatSigned(v, { suffix: "pp", missing: MISSING });
}

/** Legend tick label: signed, and only as precise as it needs to be. */
function formatTick(v) {
  if (v === 0) return "0";
  const abs = Math.abs(v);
  const text = Number.isInteger(abs) ? String(abs) : abs.toFixed(1);
  return `${v > 0 ? "+" : MINUS}${text}`;
}

/** Poll dates are date-only strings, which formatDateShort reads in UTC. */
function formatDate(dateStr) {
  return dateStr ? escapeHtml(formatDateShort(dateStr)) : MISSING;
}

/**
 * The "Polled" reading. A fallback state carries its election date in
 * `poll_date`, which would pass for a poll that never happened; the dagger and
 * the fallback note already say where its numbers come from.
 */
function formatPollDate(state) {
  return state.is_fallback ? MISSING : formatDate(state.poll_date);
}

function formatYear(dateStr) {
  return /^\d{4}/.test(dateStr ?? "") ? dateStr.slice(0, 4) : MISSING;
}

function formatPercent(value) {
  return Number.isFinite(value) ? `${value.toFixed(1)}%` : MISSING;
}

/**
 * Tint class for a signed value: `pos` = the left bloc is ahead (red),
 * `neg` = the right bloc is ahead (blue). Same semantics on both maps and in
 * the table; only the palette changed. A value that reads 0.0 stays untinted —
 * neither bloc leads, the same Level rule as the federal lead chart.
 */
function diffClass(value) {
  if (!Number.isFinite(value) || isLevel(value)) return "";
  return value > 0 ? "pos" : "neg";
}

/**
 * Direction wording for one map's value, shared by the path labels and the
 * tooltip so the two cannot disagree: "Left leads" / "Right leads" / "Level"
 * for the current difference, "to the left" / "to the right" / "no change" for
 * the shift since the election. Null when there is no value.
 */
function directionLabel(valueKey, value) {
  if (!Number.isFinite(value)) return null;
  if (valueKey === "change") {
    if (isLevel(value)) return "no change";
    return value > 0 ? "to the left" : "to the right";
  }
  if (isLevel(value)) return "Level";
  return value > 0 ? "Left leads" : "Right leads";
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// --- Maps ------------------------------------------------------------------

/**
 * Paint one state through two independent channels, because a single one has
 * reportedly failed in the wild: on iOS Safari with a content blocker (AdGuard)
 * active, every state came out in the asset's baked-in slate while the legend
 * kept its colours. Stripping the inline style reproduces exactly that symptom;
 * the extension's actual mechanism is unconfirmed, so defend against both a
 * stripped style and an injected rule. The presentation attribute survives a stripped or rewritten style attribute;
 * the !important inline style beats any author stylesheet rule, including an
 * injected `path { fill: … !important }`. No page rule sets fill on map paths,
 * so the !important costs nothing. data-fill records the intended colour for
 * the scoped rule below and for the self-check.
 */
function paintState(path, color) {
  path.dataset.fill = color;
  path.setAttribute("fill", color);
  path.style.setProperty("fill", color, "important");
}

/**
 * Third paint channel: one !important rule per state, scoped to this map. It
 * only matters when the inline style is gone AND some other author rule beats
 * the attribute — a style stripper together with an injected sheet — and the
 * scoping selector outranks a generic `svg path` rule. The data-map scope is
 * required: an inlined SVG <style> applies to the whole document, and both maps
 * use the same state ids.
 */
function injectScopedFills(svg, mapKey) {
  svg.setAttribute("data-map", mapKey);
  const rules = [...svg.querySelectorAll("path[data-fill]")].map((path) =>
    `svg[data-map="${mapKey}"] path[data-state-id="${CSS.escape(path.dataset.stateId)}"]` +
    ` { fill: ${path.dataset.fill} !important; }`
  );
  const style = document.createElementNS(SVG_NS, "style");
  style.textContent = rules.join("\n");
  svg.insertBefore(style, svg.firstChild);
}

/** "#rrggbb" → "rgb(r,g,b)", the form computed `fill` takes once spaces go. */
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16},${(n >> 8) & 255},${n & 255})`;
}

function uncoloredStates(svg) {
  return [...svg.querySelectorAll("path[data-fill]")].filter(
    (path) => getComputedStyle(path).fill.replace(/\s/g, "") !== hexToRgb(path.dataset.fill)
  );
}

/**
 * Detection only — the paint channels above do the defending. If a user-origin
 * rule or a script still wins, the map looks like plausible all-slate data next
 * to a red/blue legend, so say so in words and point at the table, which holds
 * every value. The check is debounced so it judges after asynchronous rewriters
 * have run, with a max-wait so a steady stream of mutations cannot starve it,
 * plus one late re-check for sheets injected after the first pass (those touch
 * nothing inside the SVG, so the observer never sees them). It only reads, so
 * observing the mutations cannot loop.
 */
function guardFills(container, svg) {
  let timer = 0;
  const report = () => {
    // A retry re-inlines the map into the same container; a detached SVG has no
    // computed fill and would read as a false failure.
    if (!svg.isConnected) {
      observer.disconnect();
      return;
    }
    const wrapper = container.closest(".map-wrapper") ?? container.parentElement;
    if (!wrapper) return;
    const bad = uncoloredStates(svg);
    let note = wrapper.querySelector(".map-color-warning");
    if (bad.length && !note) {
      note = document.createElement("p");
      note.className = "legend-note map-color-warning";
      note.textContent =
        "Map colours were blocked by the browser or an extension. Every value is in the table below.";
      wrapper.appendChild(note);
      console.warn("State map: fill not applied for", bad.map((p) => p.dataset.stateId).join(", "));
    } else if (!bad.length && note) {
      note.remove();
    }
  };
  let pendingSince = 0;
  const run = () => {
    timer = 0;
    pendingSince = 0;
    report();
  };
  const schedule = () => {
    const now = performance.now();
    if (!pendingSince) pendingSince = now;
    clearTimeout(timer);
    timer = now - pendingSince >= 1000 ? (run(), 0) : setTimeout(run, 300);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(svg, { subtree: true, attributes: true, attributeFilter: ["style", "fill", "class"] });
  requestAnimationFrame(schedule);
  setTimeout(report, 2000);
}

/**
 * Add the diagonal hatch used to mark states with no current survey.
 * Each inlined copy of the map needs its own pattern id — two SVGs in one
 * document cannot share one, the second definition would win for both.
 */
function injectHatchPattern(svg, patternId) {
  const defs = document.createElementNS(SVG_NS, "defs");
  const pattern = document.createElementNS(SVG_NS, "pattern");
  pattern.setAttribute("id", patternId);
  pattern.setAttribute("width", "6");
  pattern.setAttribute("height", "6");
  pattern.setAttribute("patternUnits", "userSpaceOnUse");
  pattern.setAttribute("patternTransform", "rotate(45)");

  const line = document.createElementNS(SVG_NS, "line");
  line.setAttribute("x1", "0");
  line.setAttribute("y1", "0");
  line.setAttribute("x2", "0");
  line.setAttribute("y2", "6");
  line.setAttribute("stroke", boneAlpha(CHROME_ALPHA.hatch));
  line.setAttribute("stroke-width", "1.4");

  pattern.appendChild(line);
  defs.appendChild(pattern);
  svg.insertBefore(defs, svg.firstChild);
}

// --- Map tooltip -------------------------------------------------------------
// One tooltip serves both maps, and the page-wide dismissal listeners are bound
// once, so they live at module level rather than inside renderMap.

/** The shared tooltip element, set by renderMap. */
let tooltipEl = null;

/**
 * The path the tooltip is pinned to after keyboard focus, or null when a
 * pointer opened it. Only a keyboard-anchored tooltip follows its shape on
 * scroll; a pointer-opened one has nothing left to describe once the page moves.
 */
let anchoredPath = null;

/** When the last pointer went down on a state, to tell tap/click focus from Tab. */
let lastPointerDown = -Infinity;

/** A focus event this soon after a pointerdown came from that pointer. */
const POINTER_FOCUS_WINDOW_MS = 300;

let tooltipDismissBound = false;

function hideTooltip() {
  if (tooltipEl) tooltipEl.hidden = true;
  anchoredPath = null;
}

/** Pin the tooltip beside a shape rather than to a cursor keyboard users lack. */
function anchorTooltip(path) {
  const box = path.getBoundingClientRect();
  positionTooltip(tooltipEl, box.right + 8, box.bottom + 8, box.right);
}

/**
 * Page-wide ways out. The tooltip is position:fixed, and a touch has no
 * pointerleave worth trusting, so without these a tapped state's tooltip stayed
 * on screen over whatever scrolled beneath it.
 * - scroll: a keyboard-anchored tooltip follows its shape (Tab onto a state
 *   below the fold scrolls it into view after the focus event fires); any
 *   other tooltip is hidden.
 * - pointerdown anywhere but a state hides it (tap outside).
 * - Escape hides it wherever focus is, so a hover tooltip is dismissible too.
 *   This also covers Escape on a focused state, since keydown bubbles.
 */
function bindTooltipDismissal() {
  if (tooltipDismissBound) return;
  tooltipDismissBound = true;
  window.addEventListener("scroll", () => {
    if (!tooltipEl || tooltipEl.hidden) return;
    if (anchoredPath && anchoredPath === document.activeElement) {
      anchorTooltip(anchoredPath);
    } else {
      hideTooltip();
    }
  }, { passive: true, capture: true });
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest?.(".map-container path")) hideTooltip();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideTooltip();
  });
}

/**
 * Render a single choropleth map into a container element.
 * @param {HTMLElement} container - wrapper element
 * @param {string} svgText - raw SVG markup
 * @param {Array} states - state data array
 * @param {string} valueKey - "diff" or "change"
 * @param {HTMLElement} tooltip - shared tooltip element
 */
export function renderMap(container, svgText, states, valueKey, tooltip) {
  container.innerHTML = svgText;
  const svg = container.querySelector("svg");
  if (!svg) {
    throw new Error("State map SVG did not contain an <svg> element");
  }

  // The asset ships a global `path { … }` <style>; inlined, it would apply to
  // every <path> in the document (twice, once per map). style.css already
  // styles map paths.
  svg.querySelectorAll("style").forEach((el) => el.remove());

  const max = scaleMax(valueKey);
  const stateById = Object.fromEntries(states.map((s) => [s.id, s]));

  // Colour first, before any other enhancement, so nothing that throws further
  // down can leave a state in the asset's placeholder slate. An unknown id gets
  // the scale's neutral, as a state with no value would.
  for (const path of svg.querySelectorAll("path[id]")) {
    // Both maps inline the same file, so the "DE-XX" ids would be duplicated
    // across the document. Nothing references them by id — the hatch overlay
    // copies the `d` attribute rather than <use href="#…"> — so the id moves to
    // a data attribute and the document keeps unique ids.
    path.dataset.stateId = path.id;
    path.removeAttribute("id");
    paintState(path, diffToColor(stateById[path.dataset.stateId]?.[valueKey], max));
  }
  injectScopedFills(svg, valueKey);

  // position:fixed is only relative to the viewport while no ancestor carries a
  // transform. The tooltip's markup sits inside the page's animated content, so
  // it is reparented to <body> before it is ever shown — otherwise a tooltip
  // opened during the entrance animation lands at the wrong coordinates.
  if (tooltip && tooltip.parentNode !== document.body) {
    document.body.appendChild(tooltip);
  }
  tooltipEl = tooltip;
  bindTooltipDismissal();

  // A group, not an image: role="img" would prune the per-state children and
  // with them every label a keyboard or screen-reader user can reach.
  container.setAttribute("role", "group");
  container.setAttribute("aria-label",
    valueKey === "change"
      ? "Map: change in the left–right difference since the last state election, by state"
      : "Map: current left–right difference in percentage points, by state");

  const patternId = `hatch-${valueKey}`;
  injectHatchPattern(svg, patternId);

  // Hatch overlays are drawn last so no neighbouring state paints over them.
  const hatchLayer = document.createElementNS(SVG_NS, "g");
  hatchLayer.setAttribute("class", "fallback-hatch");
  hatchLayer.setAttribute("aria-hidden", "true");
  hatchLayer.style.pointerEvents = "none";

  for (const path of svg.querySelectorAll("path[data-state-id]")) {
    const state = stateById[path.dataset.stateId];
    if (!state) continue;

    // Per-state text alternative so the map carries standalone meaning for AT.
    // aria-label only: an SVG <title> as well would pop the browser's native
    // tooltip over the custom one and repeat the label as a description.
    path.setAttribute("role", "img");
    path.setAttribute("aria-label", buildMapPathTitle(state, valueKey));
    // Every state is a tab stop: the maps are the primary reading of this page,
    // and a pointer-only map would hide half of it from keyboard users.
    path.setAttribute("tabindex", "0");

    if (state.is_fallback) {
      path.setAttribute("stroke-dasharray", "3 2");
      // Attribute plus !important inline style, like paintState: an overlay
      // that lost its fill would default to black and blot out the state.
      const hatchFill = `url(#${patternId})`;
      const overlay = document.createElementNS(SVG_NS, "path");
      overlay.setAttribute("d", path.getAttribute("d"));
      overlay.setAttribute("fill", hatchFill);
      overlay.setAttribute("stroke", "none");
      overlay.style.setProperty("fill", hatchFill, "important");
      overlay.style.stroke = "none";
      overlay.style.pointerEvents = "none";
      hatchLayer.appendChild(overlay);
    }

    const show = () => {
      tooltip.innerHTML = buildTooltip(state, valueKey);
      tooltip.hidden = false;
    };
    const showAtPointer = (e) => {
      show();
      anchoredPath = null;
      positionTooltip(tooltip, e.clientX + 14, e.clientY + 14, e.clientX);
    };

    // Pointer events cover mouse, pen and touch alike. Positioning on enter
    // means the first frame no longer paints at the previous state's spot.
    path.addEventListener("pointerenter", showAtPointer);
    path.addEventListener("pointermove", (e) => {
      positionTooltip(tooltip, e.clientX + 14, e.clientY + 14, e.clientX);
    });
    // A touch fires pointerleave straight after the tap lifts, which would
    // hide the tooltip the tap just opened; tapping elsewhere dismisses it.
    path.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "touch") hideTooltip();
    });
    path.addEventListener("pointerdown", (e) => {
      lastPointerDown = performance.now();
      if (e.pointerType === "touch") showAtPointer(e);
    });

    // Focus mirrors hover. Keyboard focus anchors to the shape; focus that a
    // click or tap just caused keeps the pointer position it already has.
    path.addEventListener("focus", () => {
      show();
      if (performance.now() - lastPointerDown > POINTER_FOCUS_WINDOW_MS) {
        anchoredPath = path;
        anchorTooltip(path);
      }
    });
    path.addEventListener("blur", hideTooltip);
  }

  svg.appendChild(hatchLayer);

  const wrapper = container.closest(".map-wrapper") ?? container.parentElement;
  if (wrapper) {
    wrapper.querySelector(".map-legend")?.remove();
    wrapper.querySelector(".map-color-warning")?.remove();
    wrapper.appendChild(buildLegend(valueKey, states.some((s) => s.is_fallback)));
  }
  guardFills(container, svg);
}

/**
 * Place the tooltip near (x, y) without letting it leave the viewport.
 *
 * The box is measured after its content is set — the old fixed 210×160 guess
 * clipped long state names and left a gap under short ones. `anchorX` is where
 * the pointer or shape actually is: in the right third of the window the
 * tooltip flips to the other side so it never covers what it describes.
 */
function positionTooltip(tooltip, x, y, anchorX = x) {
  const pad = 8;
  const box = tooltip.getBoundingClientRect();

  let left = x;
  if (anchorX > window.innerWidth * (2 / 3)) {
    left = anchorX - 14 - box.width;
  }
  left = Math.max(pad, Math.min(left, window.innerWidth - box.width - pad));

  const top = Math.max(pad, Math.min(y, window.innerHeight - box.height - pad));

  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

/**
 * Build the discrete legend for one map. Each swatch is painted by the same
 * `diffToColor` that fills the states, so the sqrt ramp the map applies is the
 * ramp the reader sees — the old shared CSS gradient was linear and therefore
 * lied about both maps at once.
 */
function buildLegend(valueKey, hasFallback) {
  const max = scaleMax(valueKey);
  const legend = document.createElement("div");
  legend.className = "map-legend";

  const swatches = document.createElement("div");
  swatches.className = "legend-swatches";
  swatches.setAttribute("aria-hidden", "true");
  for (let i = 0; i < LEGEND_SWATCHES; i++) {
    const t = (i / (LEGEND_SWATCHES - 1)) * 2 - 1;
    const swatch = document.createElement("span");
    swatch.className = "legend-swatch";
    swatch.style.background = diffToColor(t * max, max);
    swatches.appendChild(swatch);
  }
  legend.appendChild(swatches);

  const ticks = document.createElement("div");
  ticks.className = "legend-ticks";
  ticks.setAttribute("aria-hidden", "true");
  for (const value of [-max, -max / 2, 0, max / 2, max]) {
    const tick = document.createElement("span");
    tick.textContent = formatTick(value);
    ticks.appendChild(tick);
  }
  legend.appendChild(ticks);

  const ends = document.createElement("p");
  ends.className = "legend-ends";
  const low = document.createElement("span");
  low.className = "legend-item legend-right";
  low.textContent = valueKey === "change" ? "Shifted right ←" : "Right leads ←";
  const high = document.createElement("span");
  high.className = "legend-item legend-left";
  high.textContent = valueKey === "change" ? "→ Shifted left" : "→ Left leads";
  ends.append(low, high);
  legend.appendChild(ends);

  if (hasFallback) {
    const note = document.createElement("p");
    note.className = "legend-note";
    note.textContent = `Hatched: ${FALLBACK_NOTE.toLowerCase()}.`;
    legend.appendChild(note);
  }

  return legend;
}

/**
 * Plain-text label for a single state path (aria-label).
 * Reuses formatDiff and the tooltip's direction wording, no HTML.
 */
function buildMapPathTitle(state, valueKey) {
  const value = state[valueKey];
  const label = stateName(state.id, state.name);
  const prefix = state.is_fallback ? `${FALLBACK_NOTE}. ` : "";
  const direction = directionLabel(valueKey, value);
  if (!direction) {
    return `${prefix}${label}: no data`;
  }
  const valueStr = formatDiff(value);
  if (valueKey === "change" && !isLevel(value)) {
    return `${prefix}${label}: shift ${direction} ${valueStr}`;
  }
  return `${prefix}${label}: ${direction} ${valueStr}`;
}

function buildTooltip(state, valueKey) {
  const isChange = valueKey === "change";
  const value = state[valueKey];
  const valueStr = formatDiff(value);
  const direction = directionLabel(valueKey, value);
  const directionText = direction ? capitalize(direction) : "No data";
  const label = escapeHtml(stateName(state.id, state.name));
  const note = state.is_fallback
    ? `<div class="tooltip-note">${escapeHtml(FALLBACK_NOTE)}</div>`
    : "";

  if (isChange) {
    return `
      ${note}
      <div class="tooltip-title">${label}</div>
      <div class="tooltip-row"><span>Change:</span><span class="${diffClass(value)}">${valueStr}</span></div>
      <div class="tooltip-row"><span>Direction:</span><span>${directionText}</span></div>
      <div class="tooltip-row"><span>Current:</span><span>${formatDiff(state.diff)}</span></div>
      <div class="tooltip-row"><span>State election ${formatYear(state.election?.date)}:</span><span>${formatDiff(state.election?.diff)}</span></div>
    `;
  } else {
    // The member lists describe the pipeline's bloc definition; config.js keeps
    // BLOCKS.members in step with LEFT/RIGHT_PARTY_IDS in fetch_state_data.py.
    return `
      ${note}
      <div class="tooltip-title">${label}</div>
      <div class="tooltip-row"><span>Left–Right:</span><span class="${diffClass(value)}">${valueStr}</span></div>
      <div class="tooltip-row"><span>${directionText}</span></div>
      <div class="tooltip-row"><span>Left (${escapeHtml(BLOCKS.left.members)}):</span><span>${formatPercent(state.left)}</span></div>
      <div class="tooltip-row"><span>Right (${escapeHtml(BLOCKS.right.members)}):</span><span>${formatPercent(state.right)}</span></div>
      <div class="tooltip-row"><span>Polled:</span><span>${formatPollDate(state)}</span></div>
    `;
  }
}

// --- Summary ---------------------------------------------------------------

/**
 * Join the two-letter suffixes of a set of "DE-XX" state ids into a subtitle,
 * e.g. WEST_STATES → "BW, BY, HB, HH, HE, NI, NW, RP, SL, SH". Derives the
 * West/East segment subtitles from the single source in state-polling-config.js
 * so the map's classification and the subtitle can never drift apart.
 */
function stateAbbrevs(set) {
  return [...set].map((id) => id.slice(3)).join(", ");
}

/**
 * Render the summary segment bar.
 */
export function renderSegment(el, summary) {
  const maxName = escapeHtml(stateName(summary.max_state, summary.max_state_name));
  const minName = escapeHtml(stateName(summary.min_state, summary.min_state_name));
  const cards = [
    {
      label: "Ø All states",
      value: summary.avg_diff,
      sub: "Population-weighted average",
    },
    {
      label: "West Germany",
      value: summary.west_avg,
      sub: stateAbbrevs(WEST_STATES),
    },
    {
      label: "East Germany",
      value: summary.east_avg,
      sub: stateAbbrevs(EAST_STATES),
    },
    {
      label: "Range",
      value: null,
      sub: `${maxName}: ${formatDiff(summary.max_diff)} — ${minName}: ${formatDiff(summary.min_diff)}`,
      valueHtml: `<span class="${diffClass(summary.max_diff)}">${formatDiff(summary.max_diff)}</span> to <span class="${diffClass(summary.min_diff)}">${formatDiff(summary.min_diff)}</span>`,
    },
  ];

  el.innerHTML = cards.map((c) => `
    <div class="segment-card">
      <div class="segment-label">${escapeHtml(c.label)}</div>
      <div class="segment-value ${c.value !== null ? diffClass(c.value) : ""}">
        ${c.valueHtml ?? formatDiff(c.value)}
      </div>
      <div class="segment-sub">${c.sub}</div>
    </div>
  `).join("");
}

// --- Table -----------------------------------------------------------------

let sortKey = "diff";
let sortAsc = false;

/**
 * The live re-render callback for each table container, replaced on every
 * renderTable call. The delegated sort listener is bound once but has to reach
 * the current render, not the one that happened to be first.
 *
 * @type {WeakMap<HTMLElement, Function>}
 */
const tableRenderers = new WeakMap();

const TABLE_CAPTION =
  "Left and right bloc shares for all 16 German states, with the current " +
  "left–right difference, the last state election result, and the change " +
  "since. Use the column headers to sort.";

/**
 * Render the sortable data table.
 *
 * @param {HTMLElement} el  the scroll container the table is written into
 * @param {Array} states
 * @param {object} [refs]
 * @param {HTMLElement} [refs.footnoteEl]  paragraph under the table, for the † note
 * @param {HTMLElement} [refs.statusEl]    visually-hidden live region for sort announcements
 */
export function renderTable(el, states, { footnoteEl = null, statusEl = null } = {}) {
  // `sort` returns the raw value a column orders by, so a new column is one
  // entry here rather than an edit in two places.
  const columns = [
    // Sort on the displayed English name so the A–Z order matches what's shown.
    { key: "name", label: "State", fmt: (s) => nameCell(s), sort: (s) => stateName(s.id, s.name) },
    { key: "left", label: "Left %", fmt: (s) => formatPercent(s.left), sort: (s) => s.left },
    { key: "right", label: "Right %", fmt: (s) => formatPercent(s.right), sort: (s) => s.right },
    { key: "diff", label: "Difference", fmt: (s) => signedCell(s.diff), sort: (s) => s.diff },
    { key: "election_diff", label: "State election", fmt: (s) => signedCell(s.election?.diff), sort: (s) => s.election?.diff },
    { key: "change", label: "Change", fmt: (s) => signedCell(s.change), sort: (s) => s.change },
    // A fallback state shows no poll date, so it sorts as having none.
    { key: "poll_date", label: "Polled", fmt: formatPollDate, sort: (s) => (s.is_fallback ? null : s.poll_date) },
  ];

  const hasFallback = states.some((s) => s.is_fallback);

  function nameCell(s) {
    const label = escapeHtml(stateName(s.id, s.name));
    if (!s.is_fallback) return label;
    return `${label}<sup class="fallback-mark" aria-hidden="true">†</sup>` +
      `<span class="visually-hidden"> — ${escapeHtml(FALLBACK_NOTE)}</span>`;
  }

  function signedCell(value) {
    return `<span class="${diffClass(value)}">${formatDiff(value)}</span>`;
  }

  function compareSortValues(av, bv) {
    if (typeof av === "string" || typeof bv === "string") {
      return String(av ?? "").localeCompare(String(bv ?? ""), "en");
    }
    return (av ?? 0) - (bv ?? 0);
  }

  /**
   * A horizontally scrolled region is only a tab stop when it actually scrolls.
   *
   * The same pass drives the right-edge fade mask: `is-scrollable` says there
   * is content past the edge, `is-at-end` says the reader has already reached
   * it. Gating the mask on both keeps it from dimming the last column's final
   * characters at desktop widths, where nothing is hidden in the first place.
   */
  function updateScrollAffordance() {
    const scrollable = el.scrollWidth > el.clientWidth + 1;
    if (scrollable) {
      el.setAttribute("tabindex", "0");
    } else {
      el.removeAttribute("tabindex");
    }
    el.classList.toggle("is-scrollable", scrollable);
    el.classList.toggle(
      "is-at-end",
      !scrollable || el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
    );
  }

  function doRender(announce = false) {
    // Re-rendering the whole table throws focus back to <body>; remember which
    // header the keyboard was on and put it back afterwards.
    const focusedKey = document.activeElement?.closest?.("th[data-key]")?.dataset.key ?? null;

    const sortCol = columns.find((c) => c.key === sortKey) ?? columns[0];
    const sorted = [...states].sort((a, b) => {
      const cmp = compareSortValues(sortCol.sort(a), sortCol.sort(b));
      return sortAsc ? cmp : -cmp;
    });

    el.innerHTML = `
      <table class="state-table">
        <caption class="visually-hidden">${TABLE_CAPTION}</caption>
        <thead>
          <tr>
            ${columns.map((c) => {
              const active = c.key === sortKey;
              const ariaSort = active ? (sortAsc ? "ascending" : "descending") : "none";
              const cls = active ? (sortAsc ? "sort-asc" : "sort-desc") : "";
              return `
              <th scope="col" data-key="${c.key}" aria-sort="${ariaSort}" class="${cls}">
                <button type="button" class="th-sort">${c.label}<span class="sort-glyph" aria-hidden="true"></span></button>
              </th>
            `;
            }).join("")}
          </tr>
        </thead>
        <tbody>
          ${sorted.map((s) => `
            <tr${s.is_fallback ? ' class="is-fallback"' : ""}>
              ${columns.map((c) => `<td>${c.fmt(s)}</td>`).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;

    if (focusedKey) {
      el.querySelector(`th[data-key="${focusedKey}"] .th-sort`)?.focus();
    }

    updateScrollAffordance();

    if (announce && statusEl) {
      statusEl.textContent = `Sorted by ${sortCol.label}, ${sortAsc ? "ascending" : "descending"}`;
    }
  }

  if (footnoteEl) {
    footnoteEl.textContent = hasFallback ? `† ${FALLBACK_NOTE}.` : "";
    footnoteEl.hidden = !hasFallback;
  }

  // The delegated listener below outlives this call, so it must not close over
  // this call's doRender — a retry after a failed fetch renders a second time,
  // and the first closure still holds the first (stale) `states`.
  tableRenderers.set(el, doRender);

  // One delegated listener for the life of the page. Binding per <th> inside
  // doRender meant every sort added another generation of listeners.
  if (!el.dataset.sortBound) {
    el.dataset.sortBound = "true";
    el.addEventListener("click", (e) => {
      const th = e.target.closest?.("th[data-key]");
      if (!th || !el.contains(th)) return;
      const key = th.dataset.key;
      if (sortKey === key) {
        sortAsc = !sortAsc;
      } else {
        sortKey = key;
        sortAsc = key === "name";
      }
      tableRenderers.get(el)?.(true);
    });
    window.addEventListener("resize", updateScrollAffordance);
    el.addEventListener("scroll", updateScrollAffordance, { passive: true });
  }

  doRender();
}
