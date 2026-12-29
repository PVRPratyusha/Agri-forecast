"""Choose, test and use the machine learning model that predicts county yields for US corn and winter wheat.

1. Validation: every candidate predicts 2010-2017, each year from earlier years only. Lowest MAE wins.
2. Test: the winner and the baselines are measured on 2018-2025, again from earlier years only.
3. Forecast: the winner is trained on all years and predicts the first season without published yields.
4. Explain: SHAP splits each county's weather effect into the part each month's temperature and rain adds.

Prints Markdown tables and writes web/stats/us/forecast.json. Needs the files data_prep.py downloads
and requirements-ml.txt. Tree settings come from tune.py.
Run: python src/forecast.py
"""
import json
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import LinearRegression, RidgeCV

import crop_model as cm
from data_prep import CROPS, NOAA_ELEMENTS, RAW_DIR, ROOT, parse_noaa, season_weather

OUT = ROOT / "web" / "stats" / "us" / "forecast.json"
VALIDATION, TEST = (2010, 2017), (2018, 2025)
RECENT_YEARS = 5  # only forecast counties that reported a yield in this many latest years
TOP_REASONS = 4  # weather effects shown for each county
COVERAGE = 0.8  # share of real yields the range should contain
SETTINGS = ROOT / "src" / "model_settings.json"  # written by tune.py


def random_forest(settings):
    return RandomForestRegressor(60, n_jobs=1, random_state=0, **settings)


def gradient_boosting(settings):
    return HistGradientBoostingRegressor(random_state=0, early_stopping=False, **settings)


# Hand-picked settings, used until tune.py has saved better ones
random_forest.start = {"min_samples_leaf": 20, "max_features": 0.4, "max_samples": 0.3}
gradient_boosting.start = {"learning_rate": 0.06, "max_iter": 150, "max_leaf_nodes": 15, "min_samples_leaf": 100,
                           "max_features": 1.0, "l2_regularization": 0.01}
TREE_MODELS = {"Random forest": random_forest, "Gradient boosting": gradient_boosting}


def models(crop):
    tuned = json.loads(SETTINGS.read_text()).get(crop, {}) if SETTINGS.exists() else {}
    trees = {n: (lambda make=make, s=tuned.get(n, make.start): make(s)) for n, make in TREE_MODELS.items()}
    return {"Linear regression": LinearRegression, "Ridge regression": lambda: RidgeCV(alphas=cm.RIDGE_ALPHAS), **trees}


def metrics(actual, predicted):
    """MAE and RMSE in yield units, MAPE and bias in %, and R2 (1 is perfect, 0 is no better than the mean)."""
    actual, predicted = np.asarray(actual, float), np.asarray(predicted, float)
    miss = predicted - actual
    return {"MAE": np.abs(miss).mean(), "RMSE": np.sqrt((miss ** 2).mean()), "MAPE": (np.abs(miss) / actual).mean() * 100,
            "R2": 1 - (miss ** 2).sum() / ((actual - actual.mean()) ** 2).sum(), "Bias": miss.sum() / actual.sum() * 100}


def between(df, years):
    return df[df["year"].between(*years)]


def error_range(predictions):
    """Real yield / predicted yield that bounds the middle COVERAGE share of past predictions."""
    ratio = predictions["actual"] / predictions["weather"]
    return tuple(ratio.quantile([(1 - COVERAGE) / 2, (1 + COVERAGE) / 2]))


def range_coverage(predictions, years):
    """Share of real yields inside the range, when each year's range comes from earlier years only."""
    inside = []
    for year in sorted(between(predictions, years)["year"].unique()):
        low, high = error_range(predictions[predictions["year"] < year])
        now = predictions[predictions["year"] == year]
        inside.append(now["actual"].between(now["weather"] * low, now["weather"] * high))
    return float(pd.concat(inside).mean())


def season(crop, year):
    """Monthly weather of one season for every county, in the same columns as the training data."""
    long = None
    for var in ("tavg", "pcpn"):
        path = sorted(RAW_DIR.glob(f"climdiv-{NOAA_ELEMENTS[var]}cy-*"))[-1]
        part = parse_noaa(path, var, "COUNTY", year - 1, year)
        long = part if long is None else long.merge(part, on=["state", "fips", "year", "month"])
    wide = season_weather(long.assign(tmax=0.0, tmin=0.0), CROPS[crop]["season"])  # the model does not use these two
    return wide[wide["year"] == year].dropna()


def predict(train, now, key, weather, model):
    """Trend for the new year x (1 + the weather effect the model learned from every earlier year).

    Returns the predictions and the weather of each row as the difference from its county's average.
    `model` is fitted in place.
    """
    trends = cm.fit_trends(train, key)
    recent = train.groupby(key)["year"].max() > train["year"].max() - RECENT_YEARS
    trends = trends[(trends["n"] >= cm.MIN_TREND_YEARS) & recent.reindex(trends.index)]
    train, now = train[train[key].isin(trends.index)], now[now[key].isin(trends.index)]
    normals = train.groupby(key)[weather].mean()
    target = cm.yield_anomaly(train, key, trends)
    train, target = train[target.notna()], target[target.notna()]
    trend = cm.trend_yield(now, key, trends)
    x = lambda df: df[weather].to_numpy() - normals.reindex(df[key]).to_numpy()
    effect = model.fit(x(train), target.to_numpy()).predict(x(now))
    new = pd.DataFrame({"fips": now[key].to_numpy(), "state": now["state"].to_numpy(), "trend": trend.to_numpy(),
                         "effect": effect, "yield": trend.to_numpy() * (1 + effect / 100)})
    keep = (new["trend"] > 0).to_numpy()
    return new[keep].reset_index(drop=True), x(now)[keep]


def explain(model, x):
    """SHAP values: how many points of weather effect each column adds or removes, one row per prediction.

    Each row plus the returned base adds up to the model's prediction.
    """
    import shap

    if hasattr(model, "coef_"):  # linear: the inputs are differences from average, so average weather is zero
        return model.coef_ * x, float(model.intercept_)
    explainer = shap.TreeExplainer(model)
    return explainer.shap_values(x), float(np.ravel(explainer.expected_value)[0])


def table(rows, unit):
    return [f"| Model | MAE ({unit}) | RMSE ({unit}) | MAPE | R² | Bias |", "|---|---|---|---|---|---|"] + [
        f"| {name} | {m['MAE']:.1f} | {m['RMSE']:.1f} | {m['MAPE']:.1f}% | {m['R2']:.2f} | {m['Bias']:+.1f}% |"
        for name, m in rows.items()]


def run(crop):
    """Validate, test and forecast one crop: (report lines, content for forecast.json)."""
    candidates = models(crop)
    results = {name: cm.backtest(crop, VALIDATION[0], make_model=make) for name, make in candidates.items()}
    first = next(iter(results.values()))
    unit, lines, scores = first["unit"].lower(), [], {}
    for part, years in (("validation", VALIDATION), ("test", TEST)):
        base = between(first["predictions"], years)
        scores[part] = {"5-year average": metrics(base["actual"], base["average"]),
                        "Trend only": metrics(base["actual"], base["trend"])}
        for name, result in results.items():
            p = between(result["predictions"], years)
            scores[part][name] = metrics(p["actual"], p["weather"])
        lines += [f"\n## {crop}, {part} {years[0]}-{years[1]}, {len(base):,} yields\n", *table(scores[part], unit)]
    best = min(candidates, key=lambda name: scores["validation"][name]["MAE"])
    past = results[best]["predictions"]
    covered = range_coverage(past, TEST)

    df, key, weather = cm._yield_weather(crop)
    year = int(df["year"].max()) + 1
    model = candidates[best]()
    new, x = predict(df, season(crop, year), key, weather, model)
    parts, base = explain(model, x)
    assert np.allclose(parts.sum(axis=1) + base, new["effect"], atol=1e-6), "SHAP values must add up to the prediction"
    columns = [["temperature" if c.startswith("tavg") else "rain", cm._month_label(c.split("_")[1])] for c in weather]
    importance = pd.Series(np.abs(parts).mean(axis=0), [" ".join(reversed(c)) for c in columns]).sort_values(ascending=False)
    low, high = error_range(past)
    lines += [f"\nChosen on validation: {best}. Its {COVERAGE:.0%} range held {covered:.0%} of the real test yields.",
              f"{year} forecast: {len(new):,} counties, average {new['yield'].mean():.1f} {unit}, weather effect {new['effect'].mean():+.1f}%",
              f"State averages: {new.groupby('state')['yield'].mean().round().astype(int).to_dict()}",
              "Average size of each effect (SHAP): " + ", ".join(f"{n} {v:.1f}%" for n, v in importance.head(6).items())]
    return lines, {"year": year, "model": best, "mape": round(scores["test"][best]["MAPE"], 1), "covered": round(covered, 2),
                   "columns": columns, "places": {
                       r.fips: [*(round(v, 1) for v in (r.expected, r.expected * low, r.expected * high, r.trend)), round(r.effect, 1),
                                [[int(i), round(float(p[i]), 1), round(float(d[i]), 1)] for i in np.argsort(-np.abs(p))[:TOP_REASONS]]]
                       for r, p, d in zip(new.rename(columns={"yield": "expected"}).itertuples(), parts, x)}}


def main():
    crops = ("corn", "wheat")
    with ProcessPoolExecutor(2) as pool:
        done = list(pool.map(run, crops))
    for lines, _ in done:
        print("\n".join(lines))
    OUT.write_text(json.dumps({c: d for c, (_, d) in zip(crops, done)}, separators=(",", ":")))


if __name__ == "__main__":
    main()
