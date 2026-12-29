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

**How it is tested:** each year is predicted by a model trained only on earlier years. The tree models are tuned with Optuna and the final model is chosen on 2010–2017 (validation), then measured on 2018–2025 (test).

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
| Random forest | 18.3 | 16.9 | 21.7 | 12.2% | 0.69 | −2.1% |
| **Gradient boosting (chosen)** | **18.2** | **16.7** | **21.5** | **12.2%** | **0.69** | −1.8% |

**Winter wheat**, 8,831 validation and 5,789 test yields:

| Model | Validation MAE | Test MAE | Test RMSE | Test MAPE | Test R² | Test bias |
|---|---|---|---|---|---|---|
| 5-year average | 8.3 | 9.2 | 11.8 | 17.5% | 0.69 | −4.2% |
| Trend only | 7.9 | 8.7 | 11.2 | 16.9% | 0.72 | −2.3% |
| Linear regression | 7.9 | 8.9 | 11.3 | 16.7% | 0.72 | −5.4% |
| Ridge regression | 7.9 | 8.9 | 11.3 | 16.7% | 0.72 | −5.4% |
| Random forest | 7.8 | 8.5 | 11.0 | 16.3% | 0.74 | −2.9% |
| **Gradient boosting (chosen)** | **7.8** | 8.5 | 11.0 | 16.5% | 0.73 | −2.4% |

- **Corn:** the tree models beat both simple methods in both periods, because heat and drought damage is not a straight line.
- **Wheat:** gradient boosting beats the plain trend by only 2% on test MAE, so weather adds little here.
- **Tuning (Optuna):** 30 trials per model barely changed the test errors. Its main effect was to change which model is chosen.
- **What drives predictions (SHAP):** for corn, July rain, July temperature and June rain matter most. For wheat, May temperature does. The website shows the main reasons behind each county's number.
- **Likely range:** the 80% range held 86% of real corn yields and 81% of real wheat yields in the test years.
- **Check against USDA:** 2026 corn predictions average about 8% below USDA's [November state forecasts](https://esmis.nal.usda.gov/sites/default/release-files/796144/crop1126.pdf) for the 12 largest states. Most of that gap is because these are simple county averages, not weighted by acres. Iowa and Minnesota remain about 10% low after adjusting for this.
- **India:** weather did not improve the estimates, so the website uses the 5-year average.

### Why Optuna and SHAP

| Tool | Problem it solves | Why this one | How it is used here |
|---|---|---|---|
| [Optuna](https://optuna.org) | Tree models have settings, such as tree size and learning rate, that were first picked by hand | It learns from earlier trials where to look next, so it needs fewer trials than trying every combination | 30 trials for each crop and tree model, scored by MAE on 2010–2017 only, so the test years stay unseen |
| [SHAP](https://shap.readthedocs.io) | A tree model gives a number but no reason | It splits each prediction into one part per weather variable, and the parts add up exactly to the model's weather effect | Fills "Why this number?" on the website and shows which months matter most |

**Example:** for corn in Story County, Iowa, the trend gives 206 bu / acre. The 2026 weather raises it by 2.6% to 211: a hot July takes off 4.5%, a wet July adds 4.0%, and other weather adds the rest.

SHAP explains what moved the model. It does not prove that the weather caused the change in yield.

Both are free and open source, and are needed only for training. The website reads saved results, so it stays small enough for free hosting.

**Other tools:** scikit-learn, pandas, NumPy and SciPy.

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
pip install -r requirements.txt -r web/requirements.txt -r requirements-ml.txt pytest
pytest
```

**Deploy the website** for free on Vercel: `cd web && npx vercel --prod`

**Retrain the model** after new data is downloaded:

```bash
venv/bin/pip install -r requirements-ml.txt
venv/bin/python src/tune.py         # optional: search for settings again, about 6 minutes
venv/bin/python src/forecast.py     # test and predict, about 2 minutes
```

**See how Optuna searched:** `src/tune.py` records every trial. Add `--try` to search without changing the saved settings, then open the dashboard:

```bash
venv/bin/python src/tune.py --try
venv/bin/optuna-dashboard sqlite:///data/optuna.db     # http://localhost:8080
```

**Update the website's data** after running the Streamlit app once: `venv/bin/python src/india.py && venv/bin/python src/build_web_data.py`

## Project structure

| Path | Purpose |
|---|---|
| `src/data_prep.py`, `src/india.py` | Download, clean and join US and India data |
| `src/crop_model.py` | Crop ranking, weather effects and accuracy test |
| `src/tune.py` | Find model settings with Optuna |
| `src/forecast.py` | Choose, test, run and explain the yield prediction model |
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
