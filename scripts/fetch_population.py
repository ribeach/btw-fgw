from __future__ import annotations

import os

import pandas as pd
from pystatis import setup_credentials, Table

from _pipeline_io import DATA_DIR, REPO_ROOT, guard_write, read_json, write_json

OUTPUT_PATH = DATA_DIR / "population.json"

# Load .env if exists (manually to avoid dependency on python-dotenv). Comments,
# `export ` prefixes and spaces around `=` are tolerated, and variables already
# exported in the shell win over the file.
ENV_PATH = REPO_ROOT / ".env"
if ENV_PATH.exists():
    with ENV_PATH.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[len("export "):]
            if "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


AGS_TO_DE = {
    "01": "DE-SH",
    "02": "DE-HH",
    "03": "DE-NI",
    "04": "DE-HB",
    "05": "DE-NW",
    "06": "DE-HE",
    "07": "DE-RP",
    "08": "DE-BW",
    "09": "DE-BY",
    "10": "DE-SL",
    "11": "DE-BE",
    "12": "DE-BB",
    "13": "DE-MV",
    "14": "DE-SN",
    "15": "DE-ST",
    "16": "DE-TH",
}


def fetch_population():
    setup_credentials("genesis")

    print("Fetching table 12411-0010...")
    table = Table(name="12411-0010")
    table.get_data()

    df = table.data

    # Columns contain German labels from the GENESIS API response.
    code_col = "Amtlicher Gemeindeschlüssel (AGS)__Code"
    pop_col = "Bevölkerungsstand__Anzahl"
    date_col = "Stichtag"

    df[date_col] = pd.to_datetime(df[date_col])
    latest_date = df[date_col].max()
    print(f"Latest data from: {latest_date.strftime('%Y-%m-%d')}")

    df_latest = df[df[date_col] == latest_date]

    population_map = {}
    for _, row in df_latest.iterrows():
        ags_code = str(row[code_col]).zfill(2)
        if ags_code in AGS_TO_DE:
            state_id = AGS_TO_DE[ags_code]
            population_map[state_id] = int(row[pop_col])

    missing_states = sorted(set(AGS_TO_DE.values()) - set(population_map))
    if missing_states:
        raise RuntimeError(f"Missing population values for: {', '.join(missing_states)}")

    prior_count = None
    if OUTPUT_PATH.exists():
        prior_count = len(read_json(OUTPUT_PATH).get("data", {})) or None
    guard_write(len(population_map), prior_count, OUTPUT_PATH, "population states")

    # `updated` is the Destatis reference date (Stichtag), not the run time.
    write_json(
        OUTPUT_PATH,
        {
            "updated": latest_date.strftime("%Y-%m-%d"),
            "source": "Destatis (Statistisches Bundesamt)",
            "license": "dl-de/by-2-0",
            "data": population_map,
        },
        ensure_ascii=False,
    )

    print(f"Successfully saved population data to {OUTPUT_PATH}")


if __name__ == "__main__":
    fetch_population()
