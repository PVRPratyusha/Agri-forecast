# Agri Forecast

[![tests](https://github.com/PVRPratyusha/Agri-forecast/actions/workflows/tests.yml/badge.svg)](https://github.com/PVRPratyusha/Agri-forecast/actions/workflows/tests.yml)

Agri Forecast shows which crops suit a place, what yield to expect, how weather changes that yield, and what nutrition the crop provides. It covers 3,141 US counties and 311 Indian districts, using public data.

**Live site:** https://agri-forecast-app.vercel.app

## Problem

Farmers choose a crop months before they know its yield. The data that could help is public, but it is spread across many agencies in formats that don't join. This project joins it and tests how accurate the resulting yield estimates are.

## How it works

```mermaid
flowchart TD
    US[US data<br/>USDA yields, NOAA weather] --> C[Clean and join<br/>yield + growing-season weather]
    IN[India data<br/>ICRISAT yields, NASA weather] --> C
    C --> M[Analyze<br/>crop ranking, weather effects,<br/>accuracy on past years]
    M --> S[Streamlit app<br/>US, full features]
    M --> J[Small JSON files]
    J --> F[Flask website<br/>US and India]
    L[Live weather] --> S
    L --> F
```

## Results

Each year from 2010 to 2025 was estimated using a model fitted only on earlier years, then compared with the real yield.

| Average error (MAPE) | Trend + weather | Trend only | 5-year average |
|---|---|---|---|
| US corn | **15.6%** | 17.0% | 17.5% |
| US winter wheat | **16.7%** | 17.1% | 17.6% |

- **Corn:** weather helps most in extreme years. In the 2012 drought it cut the error from 46.9% to 36.5%.
- **Wheat:** the gain is too small to rely on.
- **India:** weather did not improve the estimates. The 5-year average was as good or better for all 10 crops.

## Run it

**Website (US and India).** The data is included, so no key is needed.

```bash
python3 -m venv venv
venv/bin/pip install -r web/requirements.txt
venv/bin/python web/app.py          # http://localhost:5001
```

**Streamlit app (US).** The first run downloads the data and needs a [free NASS key](https://quickstats.nass.usda.gov/api).

```bash
NASS_API_KEY=your_key ./run.sh     # http://localhost:8501
```

**Tests**

```bash
pip install -r requirements.txt -r web/requirements.txt pytest
pytest
```

**Deploy the website** for free on Vercel: `cd web && npx vercel --prod`

**Update the website's data** after running the Streamlit app once: `venv/bin/python src/india.py && venv/bin/python src/build_web_data.py`

## Project structure

| Path | Purpose |
|---|---|
| `src/data_prep.py`, `src/india.py` | Download, clean and join US and India data |
| `src/crop_model.py` | Crop ranking, weather effects and accuracy test |
| `src/backtest.py` | Print the accuracy results by year |
| `src/build_web_data.py`, `src/nutrition.py` | Prepare the website's data |
| `Application/app.py` | Streamlit app |
| `web/` | Flask website |
| `tests/` | Tests, using synthetic data |

## Limitations

- Accuracy is measured with the season's actual weather, so these are end-of-season estimates, not forecasts at planting.
- India's district yields end in 2017.
- The ranges shown for weather effects are too narrow, because nearby places share the same weather.
- Soil pH ranges are general guide values.

## Data sources

[USDA NASS](https://quickstats.nass.usda.gov/api), [USDA AMS](https://www.ams.usda.gov/services/warehouse/approved-storage-warehouses), [USDA RMA](https://www.rma.usda.gov/tools-reports/summary-of-business/cause-loss), [NOAA nClimDiv](https://www.ncei.noaa.gov/pub/data/cirs/climdiv/), [NOAA ACIS](https://www.rcc-acis.org/docs_webservices.html), [National Weather Service](https://www.weather.gov/documentation/services-web-api), [US Census Bureau](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/), [ICRISAT](https://doi.org/10.6084/m9.figshare.19615764), [NASA POWER](https://power.larc.nasa.gov/), [FAOSTAT](https://www.fao.org/faostat/en/#data/QCL), [USDA FoodData Central](https://fdc.nal.usda.gov/), [Open-Meteo](https://open-meteo.com/)
