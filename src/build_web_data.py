"""Precompute everything the Flask site in web/ shows, so the deployed app needs no pandas or model fitting.

Reads data/processed/ (written by data_prep.py and india.py) and writes web/stats/<country>/:
    index.json     states and places, and per crop: climate of good seasons, weather effects, backtest,
                   national yields
    <STATE>.json   per place: location, climate for each crop's season, yearly yields

Usage:
    python src/build_web_data.py
"""
import io
import json
import re
import zipfile

import numpy as np
import pandas as pd
import requests

import crop_model as cm
import india
from data_prep import CROPS, NOAA_ELEMENTS, PROCESSED_DIR, RAW_DIR, ROOT, download_noaa, parse_noaa
from live import STATE_NAMES

OUT = ROOT / "web" / "stats"
COUNTIES_URL = ("https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2020_Gazetteer/"
                "2020_Gaz_counties_national.zip")  # 2020 codes, like NOAA and NASS
FIRST_YIELD_YEAR = 1990  # keeps the files small; the statistics use every year


def season_climates(monthly, season, n_seasons=10):
    """crop_model.season_climate for every place at once: columns temp, rain, cold indexed by fips."""
    start, end = season
    df = monthly[monthly["month"].map(lambda m: cm.in_window(m, season))].dropna().copy()
    if start > end:
        df.loc[df["month"] >= start, "year"] += 1
    length = sum(cm.in_window(m, season) for m in range(1, 13))
    years = df.groupby(["fips", "year"]).agg(n=("temp", "size"), temp=("temp", "mean"), rain=("rain", "mean"),
                                             cold=("cold", "min"))
    years = years[years["n"] == length].reset_index().sort_values(["fips", "year"])
    return years.groupby("fips").tail(n_seasons).groupby("fips")[["temp", "rain", "cold"]].mean()


def us_inputs():
    monthly = None
    for var, name in (("tavg", "temp"), ("tmin", "cold"), ("pcpn", "rain")):
        have = sorted(RAW_DIR.glob(f"climdiv-{NOAA_ELEMENTS[var]}cy-*"))
        path = have[-1] if have else download_noaa(NOAA_ELEMENTS[var], "COUNTY")
        part = parse_noaa(path, var, "COUNTY", 2010, 2100).rename(columns={var: name})
        monthly = part if monthly is None else monthly.merge(part, on=["state", "fips", "year", "month"])
    path = india.download(COUNTIES_URL, "census_counties_2020.zip")
    with zipfile.ZipFile(path) as z:
        places = pd.read_csv(io.BytesIO(z.read(z.namelist()[0])), sep="\t", dtype=str)
    places.columns = places.columns.str.strip()
    places = pd.DataFrame({"fips": places["GEOID"], "county": places["NAME"], "state": places["USPS"],
                           "lat": places["INTPTLAT"].astype(float), "lon": places["INTPTLONG"].astype(float)})
    crops = {c: {"file": c, "season": s["season"], "ph": cm.PH_RANGE[c], "group": None} for c, s in CROPS.items()}
    return monthly, places[places["state"].isin(STATE_NAMES)], crops, STATE_NAMES


def india_inputs():
    monthly = pd.read_csv(RAW_DIR / "nasa_power_india_2025.csv", dtype={"fips": str})
    monthly = monthly.rename(columns={"tavg": "temp", "tmin": "cold", "pcpn": "rain"})
    places = pd.read_csv(PROCESSED_DIR / "india_districts.csv")
    crops = {c: {"file": india.file_name(c), "season": s["season"], "ph": s["ph"],
                 "group": "Winter (rabi)" if s["season"][0] > s["season"][1] else "Monsoon (kharif)"}
             for c, s in india.INDIA_CROPS.items()}
    return monthly, places, crops, {s: s for s in places["state"].unique()}


def load_rows(name, crop):
    """One row per place and year with yield and season climate, as crop_model.load_crop_data builds them."""
    df = pd.read_csv(PROCESSED_DIR / f"{name}_yield_weather.csv", dtype={"fips": str})
    df = df[(df["yield"] > 0) & (df["estimate"] == "final")]
    cols = {v: [c for c in df.columns if c.startswith(v)] for v in ("tavg_", "tmin_", "pcpn_")}
    return pd.DataFrame({"crop": crop, "fips": df["fips"] if "fips" in df else None, "state": df["state"],
                         "year": df["year"], "yield": df["yield"], "unit": df["unit"], "temp": df[cols["tavg_"]].mean(axis=1),
                         "rain": df[cols["pcpn_"]].mean(axis=1), "cold": df[cols["tmin_"]].min(axis=1)})


def last5(rows):
    """Average and years of the latest 5 years, the rule of crop_model.expected_yield."""
    recent = rows[rows["year"] > rows["year"].max() - 5]
    return [round(recent["yield"].mean(), 1), int(recent["year"].min()), int(recent["year"].max())]


def series(rows):
    rows = rows[rows["year"] >= FIRST_YIELD_YEAR].sort_values("year")
    return [[int(y), round(float(v), 1)] for y, v in zip(rows["year"], rows["yield"])]


def crop_summary(name):
    drivers, test = cm.weather_drivers(name), cm.backtest(name, 2010 if not name.startswith("india_") else 2005)
    out = {"effects": [], "r2": None, "rows": 0, "accuracy": None}
    if drivers and not drivers["drivers"].empty:
        d = drivers["drivers"]
        out.update(rows=drivers["rows"], places=drivers["locations"], years=drivers["years"],
                   r2=round(drivers["r2"], 3), tested=len(d), effects=[
                       {"month": e.month, "variable": e.variable, "effect": round(e.effect, 2),
                        "low": round(e.ci_low, 2), "high": round(e.ci_high, 2)}
                       for e in d[d["significant"]].head(4).itertuples()])
    if test and len(test["predictions"]) >= 900:  # fewer forecasts say too little about accuracy
        # Average miss as % of the average yield. Unlike MAPE it stays meaningful when a few yields are near zero
        p, methods = test["predictions"], list(cm.BACKTEST_METHODS)
        scale = p.groupby("year")["actual"].mean()
        by_year = test["by_year"].set_index("year")
        out["accuracy"] = {
            "n": len(p), "overall": {m: round(test["overall"][f"{m}_mae"] / p["actual"].mean() * 100, 1) for m in methods},
            "mape": {m: round(test["overall"][f"{m}_mape"], 1) for m in methods},
            "by_year": [[int(y)] + [round(by_year.loc[y, f"{m}_mae"] / scale[y] * 100, 1) for m in methods]
                        for y in by_year.index]}
    return out


def clean(value):
    """Numbers JSON can hold: no NaN, no numpy types."""
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    if isinstance(value, np.generic):
        value = value.item()
    return None if isinstance(value, float) and not np.isfinite(value) else value


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clean(value), separators=(",", ":"), ensure_ascii=False, allow_nan=False))


def build(country, monthly, places, crops, state_names):
    data = pd.concat([load_rows(s["file"], c) for c, s in crops.items()], ignore_index=True)
    stats = cm.CropModel(data.dropna(subset=["temp", "rain"])).stats
    national = pd.read_csv(PROCESSED_DIR / "national_yields.csv")
    national = national[national["country"] == country]

    index = {"crops": {}, "states": {}}
    climates = {}
    for crop, spec in crops.items():
        rows, nat = data[data["crop"] == crop], national[national["crop"] == crop]
        climates[crop] = season_climates(monthly, spec["season"]).round(2)
        index["crops"][crop] = {
            "group": spec["group"], "season": spec["season"], "ph": spec["ph"], "unit": rows["unit"].iloc[0].lower(),
            "climate": stats.loc[crop].drop("records").round(4).to_dict(), "expected": last5(rows),
            "by_place": bool(rows["fips"].notna().any()),
            "national": [[int(y), round(v)] for y, v in zip(nat["year"], nat["yield"])], **crop_summary(spec["file"])}

    has_climate = set.intersection(*(set(c.index) for c in climates.values()))
    places = places[places["fips"].isin(has_climate)].sort_values("county")
    by_place = {k: g for k, g in data.dropna(subset=["fips"]).groupby(["fips", "crop"])}
    by_state = {k: g for k, g in data.groupby(["state", "crop"])}
    for state, group in places.groupby("state"):
        code = re.sub(r"\W+", "-", state)
        index["states"][code] = {"name": state_names[state], "places": [[p.fips, p.county] for p in group.itertuples()]}
        write(OUT / country / f"{code}.json", {
            "crops": {c: {"expected": last5(by_state[state, c]),
                          "yields": None if index["crops"][c]["by_place"] else series(by_state[state, c])}
                      for c in crops if (state, c) in by_state},
            "places": {p.fips: {
                "name": p.county, "lat": p.lat, "lon": p.lon,
                "climate": {c: climates[c].loc[p.fips].tolist() for c in crops},
                "crops": {c: {"expected": last5(by_place[p.fips, c]), "yields": series(by_place[p.fips, c])}
                          for c in crops if (p.fips, c) in by_place}} for p in group.itertuples()}})
    write(OUT / country / "index.json", index)
    print(f"{country}: {len(crops)} crops, {len(index['states'])} states, {len(places)} places")


def main():
    build("us", *us_inputs())
    build("india", *india_inputs())


if __name__ == "__main__":
    main()
