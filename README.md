# German Election & Polling Dashboard

An interactive dashboard providing insights into German federal and state elections, including polling trends, historical demographics, and regional distributions.

**Live Website:** [https://ribeach.github.io/btw-fgw/](https://ribeach.github.io/btw-fgw/)

## Features

- **Federal Polling Trends** — Interactive charts showing smoothed polling data from *Forschungsgruppe Wahlen / Politbarometer* for major parties and political blocks.
- **State Polling Map** — A regional view of Germany showing the "left-vs-right" polling balance in each Bundesland, based on recent state-level surveys from *dawum.de*. Summary statistics (West/East/Total) are population-weighted for a more representative overview.
- **Historical Demographics** — Long-term analysis of Bundestag election voting patterns by age and gender (1953–present), based on *Bundeswahlleiterin Heft 4*.

All charts are interactive: hover (or tap) for exact values; on desktop, zoom and pan to explore the data.
## How It Works

The site is a static HTML/CSS/JS application hosted on GitHub Pages with no frontend build step.

### Data Pipelines
- **Federal Polling:** A daily GitHub Action fetches the latest Excel workbook from Forschungsgruppe Wahlen, converts it to JSON, and commits it to the repository. Transient upstream failures are retried, and guards refuse to overwrite good data with an empty, shrunken or regressed result.
- **State Polling:** The same action (independently, so one upstream outage does not block the other) fetches data from the Dawum API, computes weighted averages for each state, and updates the local JSON data. States without current surveys fall back to their last official Landtag election result (`scripts/state_election_results.json`) and are marked as such. Summary statistics for political blocks are weighted by the latest state population data from Destatis.
- **Population Data:** A manual script (`scripts/fetch_population.py`) fetches official state population data from the Federal Statistical Office (Destatis) via the `pystatis` library and stores it as `docs/data/population.json`.
- **Demographics:** Historical data is extracted from the official [Bundeswahlleiterin Repräsentative Wahlstatistik](https://www.bundeswahlleiterin.de/bundestagswahlen/2025/publikationen.html) (Heft 4) using a Python script that downloads the labeled CSV and stores it as JSON.

The website loads these JSON files and renders charts client-side using **Plotly.js** and custom SVG manipulations.

## Local Development

To set up the environment and run a local server:

```bash
python3.12 -m venv .venv   # Python 3.11+ required
source .venv/bin/activate
pip install -r requirements.txt

# Optional: Refresh data
python3 scripts/fetch_data.py
python3 scripts/fetch_state_data.py
# Regenerate state data after editing scripts/state_election_results.json
python3 scripts/fetch_state_data.py --force

# Optional: Refresh population data (requires a GENESIS-Online API token in .env)
# Create a .env file with PYSTATIS_GENESIS_API_USERNAME=your_token
# Separate venv: pystatis needs pandas 2, the daily pipelines use pandas 3
python3 -m venv .venv-population
.venv-population/bin/pip install -r requirements-manual.txt
.venv-population/bin/python scripts/fetch_population.py

# Start local server
python3 -m http.server -d docs
```

Then open [http://localhost:8000](http://localhost:8000).

## Privacy & GDPR Compliance

This dashboard is fully EU GDPR compliant. The application does not use any tracking scripts (such as Google Analytics), does not set any cookies, and self-hosts all necessary assets (fonts and JS libraries). When you visit the site, your browser only connects to GitHub Pages to serve the static assets.

## License

**Software:** The source code of this repository is provided under the [MIT License](LICENSE).

**Vendored assets:** The self-hosted fonts Inter and Fira Sans Condensed are licensed under the SIL Open Font License 1.1 (`docs/fonts/OFL-Inter.txt`, `docs/fonts/OFL-FiraSans.txt`). Plotly.js is MIT-licensed (`docs/js/vendor/plotly.LICENSE.txt`).

**Data:** This project fetches and renders data from various sources. The raw and processed data in the `docs/data/` folder is **not** covered by the MIT License:
- **Federal Polling:** *Forschungsgruppe Wahlen* Politbarometer / GESIS ZA2391 — © Forschungsgruppe Wahlen / GESIS ([terms of use](https://www.gesis.org/en/institute/data-usage-terms)).
- **State Polling:** *dawum.de* ([ODC-ODbL](https://opendatacommons.org/licenses/odbl/1.0/)).
- **Demographics:** *Die Bundeswahlleiterin* / Statistisches Bundesamt (Destatis) ([dl-de/by-2-0](https://www.govdata.de/dl-de/by-2-0)).
- **Population:** *Statistisches Bundesamt (Destatis)* ([dl-de/by-2-0](https://www.govdata.de/dl-de/by-2-0)).

Please consult the respective policies of these providers before reusing the datasets.
