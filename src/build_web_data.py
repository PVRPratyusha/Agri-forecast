"""Precompute everything the Flask site in web/ shows, so the deployed app needs no pandas or model fitting.

Reads data/processed/ (written by data_prep.py and india.py) and writes web/stats/<country>/:
    index.json     states and places, and per crop: climate of good seasons, weather effects, backtest,
                   national yields
    centers.json   location of every place, to find the one nearest to a visitor
    map.json       outline of every place and how well each crop does there
    <STATE>.json   per place: location, climate for each crop's season, yearly yields

Usage:
    python src/build_web_data.py
"""
import io
import json
import math
import re
import sys
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd
import requests

import crop_model as cm
import india
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "web"))
import app as site  # noqa: E402
from data_prep import CROPS, NOAA_ELEMENTS, PROCESSED_DIR, RAW_DIR, ROOT, download_noaa, parse_noaa
from live import STATE_NAMES

OUT = ROOT / "web" / "stats"
COUNTIES_URL = ("https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2020_Gazetteer/"
                "2020_Gaz_counties_national.zip")  # 2020 codes, like NOAA and NASS
COUNTY_SHAPES_URL = "https://www2.census.gov/geo/tiger/GENZ2020/shp/cb_2020_us_county_20m.zip"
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


# ----------------------------- map outlines -----------------------------

def albers(lat1, lat2, lat0, lon0):
    """Equal-area conic projection, the usual choice for maps of a single country."""
    rad = math.radians
    n = (math.sin(rad(lat1)) + math.sin(rad(lat2))) / 2
    c = math.cos(rad(lat1)) ** 2 + 2 * n * math.sin(rad(lat1))
    rho = lambda lat: math.sqrt(c - 2 * n * math.sin(rad(lat))) / n  # noqa: E731

    def project(lon, lat):
        angle = n * rad((lon - 360 if lon - lon0 > 180 else lon) - lon0)
        return rho(lat) * math.sin(angle), rho(lat) * math.cos(angle) - rho(lat0)
    return project


def svg_paths(polygons, width):
    """Fit projected polygons {id: rings} into `width` whole units and return ({id: SVG path}, height)."""
    points = [p for rings in polygons.values() for ring in rings for p in ring]
    left, top = min(p[0] for p in points), min(p[1] for p in points)
    scale = width / (max(p[0] for p in points) - left)
    paths = {}
    for key, rings in polygons.items():
        out = []
        for ring in rings:
            snapped = [(round((x - left) * scale), round((y - top) * scale)) for x, y in ring]
            steps = [(b[0] - a[0], b[1] - a[1]) for a, b in zip(snapped, snapped[1:]) if a != b]
            if len(steps) > 2:
                out.append(f"M{snapped[0][0]} {snapped[0][1]}l" + " ".join(f"{x} {y}" for x, y in steps[:-1]) + "z")
        if not out:  # smaller than the grid, such as an independent city: keep it visible as a small square
            x, y = snapped[0]
            out.append(f"M{x - 2} {y - 2}h4v4h-4z")
        paths[key] = "".join(out)
    return paths, math.ceil((max(p[1] for p in points) - top) * scale)


def us_shapes(places):
    with zipfile.ZipFile(india.download(COUNTY_SHAPES_URL, "census_county_shapes_2020.zip")) as z:
        rows = india.read_dbf(z.read("cb_2020_us_county_20m.dbf"))
        polygons = india.read_polygons(z.read("cb_2020_us_county_20m.shp"))
    lower48, alaska = albers(29.5, 45.5, 37.5, -96), albers(55, 65, 50, -154)
    shapes = {}
    for row, rings in zip(rows, polygons):
        if row["STUSPS"] in ("HI", "PR"):  # no NOAA county climate
            continue
        if row["STUSPS"] == "AK":  # smaller, in the empty corner below California
            ring_points = [[(x * 0.35 - 0.30, y * 0.35 + 0.22) for x, y in (alaska(*p) for p in r)] for r in rings]
        else:
            ring_points = [[lower48(*p) for p in r] for r in rings]
        shapes[row["GEOID"]] = ring_points
    return shapes


def india_shapes(places):
    """District outlines keyed by place; those with no yield data keep a number as key and are drawn blank."""
    project = albers(12, 28, 22, 80)
    ids = dict(zip(places["shape"].astype(int), places["fips"]))
    return {ids.get(i, str(i)): [[project(*p) for p in ring] for ring in rings]
            for i, rings in enumerate(india.district_shapes()[1])}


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


def yearly(rows):
    """Average yield of all reporting places in each year, for comparing a place with its state and country."""
    return series(rows.groupby("year", as_index=False)["yield"].mean())


def crop_summary(name):
    drivers, test = cm.weather_drivers(name), cm.backtest(name, 2010 if not name.startswith("india_") else 2005)
    out = {"effects": [], "r2": None, "rows": 0, "accuracy": None}
    if drivers and not drivers["drivers"].empty:
        d = drivers["drivers"]
        out.update(rows=drivers["rows"], places=drivers["locations"], years=drivers["years"],
                   r2=round(drivers["r2"], 3), tested=len(d), effects=[
                       {"month": e.month, "variable": e.variable, "effect": round(e.effect, 2), "min": round(e.low, 1), "max": round(e.high, 1),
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


def build(country, monthly, places, crops, state_names, shapes):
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
            "average": yearly(rows[rows["year"] > rows["year"].max() - 15]),
            "states": {re.sub(r"\W+", "-", st): yearly(g) for st, g in rows[rows["year"] > rows["year"].max() - 15].groupby("state")},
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
                          "yields": yearly(by_state[state, c])}
                      for c in crops if (state, c) in by_state},
            "places": {p.fips: {
                "name": p.county, "lat": p.lat, "lon": p.lon,
                "climate": {c: climates[c].loc[p.fips].tolist() for c in crops},
                "crops": {c: {"expected": last5(by_place[p.fips, c]), "yields": series(by_place[p.fips, c])}
                          for c in crops if (p.fips, c) in by_place}} for p in group.itertuples()}})
    write(OUT / country / "index.json", index)

    def value(fips, crop):
        """What the map shows: climate match in the US (the page adds soil pH), yield against the average
        district in India."""
        if country == "us":
            return round(site.score(climates[crop].loc[fips].tolist(), index["crops"][crop], index["crops"][crop]["ph"][0], False), 2)
        own = by_place.get((fips, crop))
        mean = index["crops"][crop]["expected"]
        return round(last5(own)[0] / mean[0], 2) if own is not None and own["year"].max() >= mean[1] else None

    write(OUT / country / "centers.json", [[p.fips, p.lat, p.lon] for p in places.itertuples() if p.fips in shapes])
    paths, height = svg_paths(shapes, 2000)
    names = {p.fips: [p.county, re.sub(r"\W+", "-", p.state)] for p in places.itertuples()}
    write(OUT / country / "map.json", {
        "size": [2000, height], "crops": list(crops), "blank": [d for k, d in paths.items() if k not in names],
        "places": {k: [*names[k], paths[k], [value(k, c) for c in crops]] for k in names if k in paths}})
    print(f"{country}: {len(crops)} crops, {len(index['states'])} states, {len(places)} places")


def main():
    us, ind = us_inputs(), india_inputs()
    build("us", *us, us_shapes(us[1]))
    build("india", *ind, india_shapes(ind[1]))


if __name__ == "__main__":
    main()
