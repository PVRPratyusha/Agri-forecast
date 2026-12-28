#!/usr/bin/env bash
# Set up and start the app. The first run installs packages and downloads the data, which needs a
# free NASS key (https://quickstats.nass.usda.gov/api):  NASS_API_KEY=your_key ./run.sh
set -euo pipefail
cd "$(dirname "$0")"

data=data/processed
if [ ! -f "$data/raspberries_yield_weather.csv" ] && [ -z "${NASS_API_KEY:-}" ]; then
  echo "No crop data yet. Get a free key at https://quickstats.nass.usda.gov/api, then run:"
  echo "  NASS_API_KEY=your_key ./run.sh"
  exit 1
fi

[ -x venv/bin/python ] || "${PYTHON:-python3}" -m venv venv
venv/bin/python -m pip install --quiet --disable-pip-version-check -r requirements.txt

# raspberries is the last crop data_prep.py writes, so its file means the download finished
[ -f "$data/raspberries_yield_weather.csv" ] || venv/bin/python src/data_prep.py
[ -f "$data/warehouses_by_county.csv" ] || venv/bin/python src/warehouses.py
[ -f "$data/insured_losses.csv" ] || venv/bin/python src/losses.py

exec venv/bin/python -m streamlit run Application/app.py "$@"
