"""Fetch dawum.de state polling data and compute left vs right difference per Bundesland."""

from __future__ import annotations

import argparse
import datetime
import math
import sys
from pathlib import Path
from typing import NoReturn

import httpx

from _pipeline_io import (
    DATA_DIR,
    get_with_retries,
    read_json,
    read_text,
    utc_stamp,
    write_json,
)

NEWEST_SURVEYS_URL = "https://api.dawum.de/newest_surveys.json"
LAST_UPDATE_URL = "https://api.dawum.de/last_update.txt"

OUTPUT_PATH = DATA_DIR / "state-polling.json"
LAST_UPDATE_PATH = DATA_DIR / "state-polling.last_update.txt"
POPULATION_PATH = DATA_DIR / "population.json"
ELECTION_RESULTS_PATH = Path(__file__).resolve().parent / "state_election_results.json"

# Survey weight = sqrt(sample size) * 0.5^(age_days / SURVEY_HALFLIFE_DAYS).
# The halflife is quoted in state-polling.html's Method footer and in CLAUDE.md;
# change them together.
SURVEY_HALFLIFE_DAYS = 30
# Assumed sample size for a survey that reports none (or a non-numeric one).
DEFAULT_SAMPLE_SIZE = 1000

# Live-state guard: a run may lose at most this many live (non-fallback) states
# vs the committed file. A real election legitimately drops its state to the
# election fallback until polls resume; elections are staggered, so more than
# this at once means a broken payload, not an election. States whose baseline
# `election.date` moved since the committed file are exempt: moving a baseline
# forward is an expected drop, and a batch edit of several baselines (after a
# cluster of spring elections) must not be refused.
MAX_LIVE_STATE_DROP = 3

# Stale-baseline guard: when a state has no officially scheduled
# `next_election` in state_election_results.json, its baseline is presumed
# stale once its term (default 5 years; `term_years` overrides, e.g. Bremen's
# 4) plus this grace period has passed.
DEFAULT_TERM_YEARS = 5
STALE_BASELINE_GRACE_DAYS = 60

# dawum Parliament IDs for the 16 Bundesländer (0 = Bundestag, 17 = EU, skip those)
STATE_PARLIAMENT_IDS = {
    "1": "DE-BW",
    "2": "DE-BY",
    "3": "DE-BE",
    "4": "DE-BB",
    "5": "DE-HB",
    "6": "DE-HH",
    "7": "DE-HE",
    "8": "DE-MV",
    "9": "DE-NI",
    "10": "DE-NW",
    "11": "DE-RP",
    "12": "DE-SL",
    "13": "DE-SN",
    "14": "DE-ST",
    "15": "DE-SH",
    "16": "DE-TH",
}

# dawum party IDs
LEFT_PARTY_IDS = {"2", "4", "5"}      # SPD, Grüne, Linke
RIGHT_PARTY_IDS = {"1", "3", "7", "101", "102"}  # CDU/CSU, FDP, AfD, CDU, CSU
FDP_PARTY_ID = "3"
SONSTIGE_PARTY_ID = "0"

# dawum party IDs we knowingly leave OUT of the left/right split (everything that
# is neither LEFT nor RIGHT). Sourced from the https://api.dawum.de Parties
# catalog (catalog checked 2026-12-13): 0 Sonstige, 6 Piraten, 8 Freie Wähler,
# 9 NPD, 10 SSW, 11 Bayernpartei, 12 ÖDP, 13 Die PARTEI, 14 BVB/FW,
# 15 Tierschutzpartei, 16 BIW (Bürger in Wut), 17 Familie, 18 Volt,
# 21 bunt.saar, 22 BfTh, 23 BSW, 24 Plus Brandenburg, 25 WerteUnion,
# 29 Thüringen.Gerecht. A Results party ID outside LEFT/RIGHT/NEUTRAL is a
# newly-introduced party we have not triaged -> warn instead of silently
# dropping it.
KNOWN_NEUTRAL_PARTY_IDS = {
    "0", "6", "8", "9", "10", "11", "12", "13", "14",
    "15", "16", "17", "18", "21", "22", "23", "24", "25", "29",
}

# West and East state IDs for summary averages.
# Keep in sync with WEST_STATES/EAST_STATES in docs/js/state-polling-config.js.
WEST_STATES = {"DE-BW", "DE-BY", "DE-HB", "DE-HH", "DE-HE", "DE-NI", "DE-NW", "DE-RP", "DE-SL", "DE-SH"}
EAST_STATES = {"DE-BB", "DE-BE", "DE-MV", "DE-SN", "DE-ST", "DE-TH"}

# Party IDs already reported via a WARN, so each unknown ID is logged once.
_warned_party_ids: set[str] = set()


def _parse_date(value: object) -> datetime.date | None:
    """ISO date -> date, or None for a missing/malformed value."""
    if not isinstance(value, str):
        return None
    try:
        return datetime.date.fromisoformat(value)
    except ValueError:
        return None


def check_last_update(client: httpx.Client, force: bool = False) -> str | None:
    """Fetch dawum's last-update timestamp.

    Returns None when it matches the committed detector (nothing to do), else
    the timestamp to persist after a successful write. Returns "" when the
    timestamp could not be fetched: fetch anyway, but persist nothing unless
    the surveys payload carries its own timestamp. `force` skips the
    comparison, for regenerating after editing a local input
    (state_election_results.json, population.json, the weighting code).
    """
    try:
        resp = get_with_retries(client, LAST_UPDATE_URL, timeout=10.0)
        resp.raise_for_status()
        remote_ts = resp.text.strip()
    except Exception as e:
        print(f"WARN: could not fetch last_update.txt: {e}", file=sys.stderr)
        return ""

    if force:
        print(f"--force: ignoring change detector (last_update={remote_ts}).")
        return remote_ts

    if LAST_UPDATE_PATH.exists():
        local_ts = read_text(LAST_UPDATE_PATH).strip()
        if local_ts == remote_ts:
            print(f"Data unchanged (last_update={remote_ts}), skipping.")
            return None

    return remote_ts


def survey_weight(survey: dict, age_days: int) -> float:
    """sqrt(sample size) * 0.5^(age_days / SURVEY_HALFLIFE_DAYS)."""
    survey_id = survey.get("Survey_ID", "?")
    if "Surveyed_Persons" not in survey:
        print(
            f"WARN: survey {survey_id} missing Surveyed_Persons; using {DEFAULT_SAMPLE_SIZE}",
            file=sys.stderr,
        )
        n = float(DEFAULT_SAMPLE_SIZE)
    else:
        try:
            n = float(survey["Surveyed_Persons"])
        except (TypeError, ValueError):
            print(
                f"WARN: survey {survey_id} non-numeric Surveyed_Persons "
                f"{survey['Surveyed_Persons']!r}; using {DEFAULT_SAMPLE_SIZE}",
                file=sys.stderr,
            )
            n = float(DEFAULT_SAMPLE_SIZE)

    return math.sqrt(max(n, 1)) * (0.5 ** (age_days / SURVEY_HALFLIFE_DAYS))


def compute_weighted_diff(
    surveys: list[dict], fdp_prior: float = 0.0
) -> tuple[float, float, float, str] | None:
    """
    Weighted average of left/right across multiple institute surveys
    (weights from `survey_weight`).
    Returns (left, right, diff, most_recent_date), or None when no survey
    survives validation (the caller then uses the election fallback).

    `diff` is the difference of the ROUNDED blocs, so the published left,
    right and diff columns always agree with each other (and with the
    fallback path and the federal page's convention).

    FDP (part of the right bloc) is often not reported separately in state
    polls: the pollster folds it into Sonstige. Counting that as 0% would
    understate the right bloc against an election baseline that always
    includes FDP. A survey without an FDP figure therefore gets an imputed
    one: the weighted mean FDP share of this state's surveys that do report
    it, or `fdp_prior` (FDP's share at the last state election) when none do —
    capped at the survey's own Sonstige figure, since that is where the FDP
    share sits, so the imputation never moves more than the pollster's
    "others" into the right bloc.
    """
    today = datetime.date.today()
    total_weight = 0.0
    weighted_left = 0.0
    weighted_right = 0.0
    latest_date = ""
    weighted_rows: list[tuple[float, dict]] = []

    for s in surveys:
        survey_id = s.get("Survey_ID", "?")
        date_str = s.get("Date", "")
        if not date_str:
            print(f"WARN: survey {survey_id} missing Date; skipping", file=sys.stderr)
            continue
        survey_date = _parse_date(date_str)
        if survey_date is None:
            # A typo'd date must neither become the published poll_date nor
            # keep a guessed weight.
            print(f"WARN: survey {survey_id} unparseable Date {date_str!r}; skipping", file=sys.stderr)
            continue
        if survey_date > today + datetime.timedelta(days=1):
            # Skipped rather than clamped: a future date would otherwise get
            # an exponentially growing weight, and clamping it would publish a
            # poll_date no source reported. One day of slack absorbs timezones.
            print(f"WARN: survey {survey_id} future-dated {date_str}; skipping", file=sys.stderr)
            continue

        age_days = max((today - survey_date).days, 0)
        latest_date = max(latest_date, survey_date.isoformat())
        weight = survey_weight(s, age_days)

        results = s.get("Results", {})
        weighted_rows.append((weight, results))
        for pid in results:
            if (
                pid not in LEFT_PARTY_IDS
                and pid not in RIGHT_PARTY_IDS
                and pid not in KNOWN_NEUTRAL_PARTY_IDS
                and pid not in _warned_party_ids
            ):
                print(
                    f"WARN: unknown dawum party ID {pid} in survey results "
                    f"(not in left/right/neutral whitelist)",
                    file=sys.stderr,
                )
                _warned_party_ids.add(pid)

    reported_fdp = [
        (weight, float(results[FDP_PARTY_ID]))
        for weight, results in weighted_rows
        if FDP_PARTY_ID in results
    ]
    reported_weight = sum(weight for weight, _ in reported_fdp)
    fdp_estimate = (
        sum(weight * share for weight, share in reported_fdp) / reported_weight
        if reported_weight > 0
        else fdp_prior
    )

    for weight, results in weighted_rows:
        left = sum(float(results.get(pid, 0)) for pid in LEFT_PARTY_IDS)
        right = sum(float(results.get(pid, 0)) for pid in RIGHT_PARTY_IDS)
        if FDP_PARTY_ID not in results:
            right += min(fdp_estimate, float(results.get(SONSTIGE_PARTY_ID, 0)))

        weighted_left += weight * left
        weighted_right += weight * right
        total_weight += weight

    if total_weight == 0:
        return None

    left, right = round(weighted_left / total_weight, 1), round(weighted_right / total_weight, 1)
    return left, right, round(left - right, 1), latest_date


def warn_stale_baselines(election_data: dict, today: datetime.date) -> None:
    """Warn (never fail) when a state's election baseline has been superseded.

    The deadline is the officially scheduled `next_election` when one is set
    and still after the baseline; otherwise the baseline date plus
    `term_years` (default DEFAULT_TERM_YEARS) plus a grace period. The
    explicit date matters where the term rule misfires, e.g. Berlin's 2023
    repeat election did not restart the 2021 term.
    """
    for state_id in STATE_PARLIAMENT_IDS.values():
        election = election_data.get(state_id, {})
        baseline = _parse_date(election.get("date"))
        if baseline is None:
            continue  # reported by the per-state recency-filter warning

        deadline = _parse_date(election.get("next_election"))
        if election.get("next_election") and (deadline is None or deadline <= baseline):
            # Usually left behind after the baseline was updated to that very
            # election; fall back to the term rule instead of warning forever.
            print(
                f"WARN: {state_id} next_election {election.get('next_election')!r} is not a "
                f"date after the baseline {baseline}; ignoring it",
                file=sys.stderr,
            )
            deadline = None
        if deadline is None:
            term_years = int(election.get("term_years", DEFAULT_TERM_YEARS))
            try:
                term_end = baseline.replace(year=baseline.year + term_years)
            except ValueError:  # 29 February into a non-leap year
                term_end = baseline.replace(year=baseline.year + term_years, day=28)
            deadline = term_end + datetime.timedelta(days=STALE_BASELINE_GRACE_DAYS)

        if today > deadline:
            print(
                f"::warning::{state_id} election baseline {baseline} is past its next "
                f"election ({deadline}); update {ELECTION_RESULTS_PATH.name}",
                file=sys.stderr,
            )


def _refuse(message: str) -> NoReturn:
    print(f"ERROR: refusing to write {OUTPUT_PATH}: {message}", file=sys.stderr)
    sys.exit(1)


def fetch_and_convert(force: bool = False) -> None:
    with httpx.Client(follow_redirects=True, timeout=30.0) as client:
        remote_ts = check_last_update(client, force=force)
        if remote_ts is None:
            return

        print(f"Fetching {NEWEST_SURVEYS_URL}...")
        try:
            resp = get_with_retries(client, NEWEST_SURVEYS_URL)
            resp.raise_for_status()
            api_data = resp.json()
        except Exception as e:
            print(f"ERROR: could not fetch/parse {NEWEST_SURVEYS_URL}: {e}", file=sys.stderr)
            sys.exit(1)

    # Validate the payload before computing anything: a 200 with an error
    # object or an empty Surveys map would otherwise silently push all 16
    # states onto the stale election fallback.
    surveys_raw = api_data.get("Surveys") if isinstance(api_data, dict) else None
    if not isinstance(surveys_raw, dict) or not surveys_raw:
        _refuse(f"{NEWEST_SURVEYS_URL} has no non-empty 'Surveys' object")

    # The payload carries the same timestamp as last_update.txt; prefer it, so
    # the detector is still persisted when last_update.txt failed.
    remote_ts = (api_data.get("Database") or {}).get("Last_Update") or remote_ts

    surveys_by_parliament: dict[str, list[dict]] = {}
    for survey in surveys_raw.values():
        if not isinstance(survey, dict):
            continue
        pid = str(survey.get("Parliament_ID", ""))
        if pid in STATE_PARLIAMENT_IDS:
            surveys_by_parliament.setdefault(pid, []).append(survey)
    if not surveys_by_parliament:
        _refuse(f"no survey in {NEWEST_SURVEYS_URL} belongs to a state parliament")

    election_data = read_json(ELECTION_RESULTS_PATH)["states"]
    warn_stale_baselines(election_data, datetime.date.today())

    parliaments = api_data.get("Parliaments") or {}

    states = []
    for pid, state_id in STATE_PARLIAMENT_IDS.items():
        surveys = surveys_by_parliament.get(pid, [])
        election = election_data.get(state_id, {})

        election_date = election.get("date", "")
        election_day = _parse_date(election_date)
        if election_day is None:
            print(
                f"WARN: {state_id} has no valid election_date ({election_date!r}); "
                f"recency filter disabled (all surveys kept)",
                file=sys.stderr,
            )
        else:
            # Drop surveys from on or before the last election. Undated or
            # malformed dates pass through so compute_weighted_diff reports
            # and skips them.
            surveys = [
                s for s in surveys
                if (d := _parse_date(s.get("Date"))) is None or d > election_day
            ]

        result = None
        if surveys:
            fdp_prior = float(
                (election.get("components", {}).get("right", {}) or {}).get("FDP", 0.0)
            )
            result = compute_weighted_diff(surveys, fdp_prior)

        if result is not None:
            left, right, diff, poll_date = result
            is_fallback = False
        else:
            # Fallback: use election result
            left = round(election.get("left", 0.0), 1)
            right = round(election.get("right", 0.0), 1)
            diff = round(left - right, 1)
            poll_date = election_date
            is_fallback = True

        election_diff = round(election.get("left", 0.0) - election.get("right", 0.0), 1)
        change = round(diff - election_diff, 1)

        name = election.get("name") or (parliaments.get(pid) or {}).get("Shortcut", state_id)

        states.append({
            "id": state_id,
            "name": name,
            "left": left,
            "right": right,
            "diff": diff,
            "poll_date": poll_date,
            "election": {
                "date": election.get("date", ""),
                "left": round(election.get("left", 0.0), 1),
                "right": round(election.get("right", 0.0), 1),
                "diff": election_diff,
            },
            "change": change,
            "is_fallback": is_fallback,
        })

    # Summary stats weighted by population
    pop_data = {}
    if POPULATION_PATH.exists():
        pop_data = read_json(POPULATION_PATH).get("data", {})
        expected = set(STATE_PARLIAMENT_IDS.values())
        if pop_data and set(pop_data) != expected:
            # A weight of 1.0 next to populations in the millions would
            # silently drop the missing state from the averages.
            print(
                f"WARN: {POPULATION_PATH.name} missing "
                f"{sorted(expected - set(pop_data))} (extra: {sorted(set(pop_data) - expected)}); "
                f"falling back to equal weights",
                file=sys.stderr,
            )
            pop_data = {}

    def weighted_avg(state_list):
        total_pop = sum(pop_data.get(s["id"], 1.0) for s in state_list)
        if total_pop == 0:
            return 0.0
        weighted_sum = sum(s["diff"] * pop_data.get(s["id"], 1.0) for s in state_list)
        return round(weighted_sum / total_pop, 1)

    west_states_list = [s for s in states if s["id"] in WEST_STATES]
    east_states_list = [s for s in states if s["id"] in EAST_STATES]

    max_state = max(states, key=lambda s: s["diff"])
    min_state = min(states, key=lambda s: s["diff"])

    summary = {
        "avg_diff": weighted_avg(states),
        "west_avg": weighted_avg(west_states_list),
        "east_avg": weighted_avg(east_states_list),
        "max_state": max_state["id"],
        "max_state_name": max_state["name"],
        "max_diff": max_state["diff"],
        "min_state": min_state["id"],
        "min_state_name": min_state["name"],
        "min_diff": min_state["diff"],
    }

    output = {
        "updated": utc_stamp(),
        "source": "dawum.de (ODC-ODbL)",
        "summary": summary,
        "states": states,
    }

    # Write-guards. `states` always holds all 16 ids (fallback included), so a
    # count check can never fire; guard the number of LIVE states instead.
    if len(states) != len(STATE_PARLIAMENT_IDS):
        _refuse(f"expected {len(STATE_PARLIAMENT_IDS)} states, got {len(states)}")
    prior = read_json(OUTPUT_PATH) if OUTPUT_PATH.exists() else {}
    live = sum(not s["is_fallback"] for s in states)
    if live == 0:
        _refuse("no state has live survey data (all 16 on the election fallback)")
    prior_by_id = {p.get("id"): p for p in prior.get("states", [])}
    unexpected_drops = [
        s["id"]
        for s in states
        if s["is_fallback"]
        and (p := prior_by_id.get(s["id"])) is not None
        and not p.get("is_fallback", False)
        and (p.get("election") or {}).get("date") == s["election"]["date"]
    ]
    if len(unexpected_drops) > MAX_LIVE_STATE_DROP:
        _refuse(
            f"{len(unexpected_drops)} states with an unchanged election baseline lost "
            f"their live survey data ({', '.join(unexpected_drops)}); aborting"
        )

    # The weights' run-date factor cancels in the normalized averages, so the
    # values only change when the survey set does. Skip the write (and the
    # detector, which would itself be a commit) when nothing but `updated`
    # would change; `updated` therefore means "last data change".
    if (
        prior.get("states") == states
        and prior.get("summary") == summary
        and prior.get("source") == output["source"]
    ):
        print("State polling unchanged vs committed state-polling.json; skipping write.")
        return

    write_json(OUTPUT_PATH, output, ensure_ascii=False)
    print(f"Wrote {len(states)} states ({live} live) to {OUTPUT_PATH}")

    if remote_ts:
        LAST_UPDATE_PATH.write_text(remote_ts, encoding="utf-8")
        print(f"Cached last_update: {remote_ts}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--force",
        action="store_true",
        help="ignore the dawum change detector, e.g. after editing "
        "state_election_results.json or population.json (the live-state "
        "guard still applies, but exempts states whose baseline moved)",
    )
    fetch_and_convert(force=parser.parse_args().force)


if __name__ == "__main__":
    main()
