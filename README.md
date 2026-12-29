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

## Machine learning

**What it predicts:** the yield of US corn and winter wheat in each county, in bushels per acre. This is supervised regression.

> Predicted yield = the county's long-term trend × (1 + weather effect learned from monthly temperature and rain)

**2026 prediction:** yields for 1,835 corn and 1,199 wheat counties, each with a likely range, made before the county yields are published. They are shown on the website.

**How it is tested:** each year is predicted by a model trained only on earlier years. The model is chosen on 2010–2017 (validation), then measured on 2018–2025 (test).

| Metric | Meaning |
|---|---|
| MAE | Average miss, in bu / acre |
| RMSE | Like MAE, but large misses count more |
| MAPE | Average miss as a share of the real yield |
| R² | Share of the differences in yield explained; 1 is perfect |
| Bias | Whether predictions run too high (+) or too low (−) overall |

**Corn**, 12,513 validation and 11,138 test yields:

| Model | Validation MAE | Test MAE | Test RMSE | Test MAPE | Test R² | Test bias |
|---|---|---|---|---|---|---|
| 5-year average | 23.7 | 17.6 | 23.0 | 13.3% | 0.65 | −2.0% |
| Trend only | 21.4 | 17.4 | 22.5 | 13.1% | 0.67 | −1.3% |
| Linear regression | 19.2 | 18.4 | 23.3 | 13.2% | 0.64 | −3.4% |
| Ridge regression | 19.2 | 18.4 | 23.3 | 13.2% | 0.64 | −3.4% |
| **Random forest (chosen)** | **18.3** | **16.9** | **21.7** | **12.3%** | **0.69** | −2.1% |
| Gradient boosting | 18.3 | 16.9 | 21.9 | 12.3% | 0.69 | −2.2% |

**Winter wheat**, 8,831 validation and 5,789 test yields:

| Model | Validation MAE | Test MAE | Test RMSE | Test MAPE | Test R² | Test bias |
|---|---|---|---|---|---|---|
| 5-year average | 8.3 | 9.2 | 11.8 | 17.5% | 0.69 | −4.2% |
| Trend only | 7.9 | 8.7 | 11.2 | 16.9% | 0.72 | −2.3% |
| Linear regression | 7.9 | 8.9 | 11.3 | 16.7% | 0.72 | −5.4% |
| **Ridge regression (chosen)** | **7.9** | 8.9 | 11.3 | 16.7% | 0.72 | −5.4% |
| Random forest | 8.0 | 8.5 | 11.0 | 16.4% | 0.73 | −2.4% |
| Gradient boosting | 8.1 | 8.4 | 10.9 | 16.2% | 0.74 | −2.2% |

- **Corn:** the tree models beat both simple methods in both periods, because heat and drought damage is not a straight line.
- **Wheat:** the models are nearly tied. The one chosen on validation did not beat the plain trend on test MAE.
- **Likely range:** the 80% range held 86% of real corn yields and 80% of real wheat yields in the test years.
- **Check against USDA:** 2026 corn predictions average about 9% below USDA's [November state forecasts](https://esmis.nal.usda.gov/sites/default/release-files/796144/crop1126.pdf) for the 12 largest states. About half of that gap is because counties are not weighted by acres here.
- **India:** weather did not improve the estimates, so the website uses the 5-year average.

**Tools:** scikit-learn, pandas, NumPy and SciPy.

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

**Retrain the model** after new data is downloaded: `venv/bin/python src/forecast.py` (about 2 minutes)

**Update the website's data** after running the Streamlit app once: `venv/bin/python src/india.py && venv/bin/python src/build_web_data.py`

## Project structure

| Path | Purpose |
|---|---|
| `src/data_prep.py`, `src/india.py` | Download, clean and join US and India data |
| `src/crop_model.py` | Crop ranking, weather effects and accuracy test |
| `src/forecast.py` | Choose, test and run the yield prediction model |
| `src/backtest.py` | Print the ridge accuracy results by year |
| `src/build_web_data.py`, `src/nutrition.py` | Prepare the website's data |
| `Application/app.py` | Streamlit app |
| `web/` | Flask website |
| `tests/` | Tests, using synthetic data |

## Limitations

- Predictions use the season's actual weather, so they can be made at the end of a season, not at planting.
- India's district yields end in 2017.
- The ranges shown for weather effects are too narrow, because nearby places share the same weather.
- Soil pH ranges are general guide values.

## Data sources

[USDA NASS](https://quickstats.nass.usda.gov/api), [USDA AMS](https://www.ams.usda.gov/services/warehouse/approved-storage-warehouses), [USDA RMA](https://www.rma.usda.gov/tools-reports/summary-of-business/cause-loss), [NOAA nClimDiv](https://www.ncei.noaa.gov/pub/data/cirs/climdiv/), [NOAA ACIS](https://www.rcc-acis.org/docs_webservices.html), [National Weather Service](https://www.weather.gov/documentation/services-web-api), [US Census Bureau](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/), [ICRISAT](https://doi.org/10.6084/m9.figshare.19615764), [NASA POWER](https://power.larc.nasa.gov/), [FAOSTAT](https://www.fao.org/faostat/en/#data/QCL), [USDA FoodData Central](https://fdc.nal.usda.gov/), [Open-Meteo](https://open-meteo.com/)
