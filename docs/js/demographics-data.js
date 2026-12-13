/**
 * Load demographics JSON and compute selection values.
 */

import { fetchJson } from "./shared.js";

export async function loadDemographicsData() {
  const json = await fetchJson("data/demographics.json");
  // Checked here, before anything walks `genders`, so a malformed file reaches
  // the reader as this message rather than a raw TypeError.
  const genders = json?.genders;
  if (!genders || typeof genders !== "object" || !getElectionYears(json).length) {
    throw new Error("Demographics dataset is empty");
  }
  return json;
}

/**
 * Compute the y-value for a selection at a given election year.
 *
 * Sums the selected parties' percentages for the given gender and age bracket.
 * - Missing age bracket for a year -> null (line gap)
 * - Missing party within an existing row -> 0 (party didn't exist yet)
 * - Union = CDU + CSU; missing CDU/CSU values contribute 0
 */
export function computeSelectionValue(data, gender, ageBracket, parties, year) {
  const genderData = data.genders[gender];
  if (!genderData) return null;

  const electionData = genderData.elections[String(year)];
  if (!electionData) return null;

  const bracketData = electionData[ageBracket];
  if (!bracketData) return null;

  let sum = 0;

  for (const party of parties) {
    if (party === "union") {
      sum += bracketData.cdu ?? 0;
      sum += bracketData.csu ?? 0;
    } else {
      sum += bracketData[party] ?? 0;
    }
  }

  return Math.round(sum * 10) / 10;
}

/**
 * Get all election years present in the data.
 */
export function getElectionYears(data) {
  const years = new Set();
  for (const genderData of Object.values(data?.genders ?? {})) {
    for (const year of Object.keys(genderData?.elections ?? {})) {
      years.add(parseInt(year, 10));
    }
  }
  return [...years].sort((a, b) => a - b);
}

/**
 * X-axis years for the chart and table: the data's years plus every federal
 * election inside their span. The representative statistic was suspended in
 * 1994 and 1998; without those years on the axis the lines would bridge
 * 1990–2002 as if the data were continuous. computeSelectionValue returns
 * null for them, so they render as gaps. Kept apart from getElectionYears,
 * which doubles as the loader's emptiness check and must see only real data.
 *
 * @param {object} data  the demographics JSON
 * @param {string[]} electionDates  "YYYY-MM-DD" federal election dates
 * @returns {number[]} sorted years, or [] when the data has none
 */
export function getAxisYears(data, electionDates) {
  const dataYears = getElectionYears(data);
  if (!dataYears.length) return [];
  const first = dataYears[0];
  const last = dataYears[dataYears.length - 1];
  const years = new Set(dataYears);
  for (const dateStr of electionDates) {
    const year = Number(String(dateStr).slice(0, 4));
    if (year >= first && year <= last) years.add(year);
  }
  return [...years].sort((a, b) => a - b);
}
