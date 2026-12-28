"""Download and merge crop yield and weather for India, by district, plus national yields from FAOSTAT.

District yield: ICRISAT District Level Database, 1966-2017, 311 districts at their 1966 boundaries.
                ICRISAT's own API (http://data.icrisat.org/dld/) was offline when this was written, so this
                reads the cleaned copy on Figshare: https://doi.org/10.6084/m9.figshare.19615764
Weather:        NASA POWER monthly API at each district's centre, 1981 onward  https://power.larc.nasa.gov/
National yield: FAOSTAT bulk download, 1961 onward  https://www.fao.org/faostat/en/#data/QCL

No API key is needed. Output has the same columns as data_prep.py, so crop_model.py works on it unchanged:
use crop names like "india_rice".

Usage:
    python src/india.py
"""
import calendar
import difflib
import re
import struct
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import requests

from data_prep import PROCESSED_DIR, RAW_DIR

FIGSHARE = "https://ndownloader.figshare.com/files/"
YIELD_FILE, SHAPE_FILE = "34844304", "34844298"
POWER_URL = "https://power.larc.nasa.gov/api/temporal/monthly/point"
POWER_VARS = {"T2M": "tavg", "T2M_MIN": "tmin", "PRECTOTCORR": "pcpn"}
FIRST_YEAR = 1981  # NASA POWER starts here
FAO_URL = ("https://bulks-faostat.fao.org/production/"
           "Production_Crops_Livestock_E_All_Data_(Normalized).zip")
MIN_AREA = 1.0  # thousand hectares; yields from smaller plantings are mostly rounding noise

# column: name in the ICRISAT file. season: (start, end) month, wrapping when start > end.
# ph: approximate preferred soil range, a guide value from general extension guidance.
# ICRISAT labels a crop year by its first half (2010 = 2010-11), so winter (rabi) crops are harvested in
# year + 1. Checked against FAOSTAT: year-to-year changes correlate at 0.93-0.96 with that shift for wheat,
# chickpea and mustard, and are negatively correlated without it. Monsoon (kharif) crops need no shift.
INDIA_CROPS = {
    "rice": {"column": "RICE", "season": (6, 10), "ph": (5.0, 7.0), "fao": "Rice"},
    "maize": {"column": "MAIZE", "season": (6, 10), "ph": (5.8, 7.0), "fao": "Maize (corn)"},
    "soybean": {"column": "SOYABEAN", "season": (6, 10), "ph": (6.0, 7.0), "fao": "Soya beans"},
    "groundnut": {"column": "GROUNDNUT", "season": (6, 10), "ph": (5.8, 7.0), "fao": "Groundnuts, excluding shelled"},
    "cotton": {"column": "COTTON", "season": (6, 12), "ph": (5.8, 8.0), "fao": "Seed cotton, unginned"},
    "pearl millet": {"column": "PEARL.MILLET", "season": (6, 10), "ph": (6.0, 8.0), "fao": None},
    "sorghum": {"column": "KHARIF.SORGHUM", "season": (6, 10), "ph": (5.8, 8.0), "fao": "Sorghum"},
    "wheat": {"column": "WHEAT", "season": (11, 3), "ph": (6.0, 7.5), "fao": "Wheat"},
    "chickpea": {"column": "CHICKPEA", "season": (10, 3), "ph": (6.0, 8.0), "fao": "Chick peas, dry"},
    "mustard": {"column": "RAPESEED.AND.MUSTARD", "season": (10, 3), "ph": (6.0, 7.5), "fao": "Rape or colza seed"},
}
US_FAO = {"corn": "Maize (corn)", "wheat": "Wheat", "sugarbeets": "Sugar beet", "sugarcane": "Sugar cane",
          "carrots": "Carrots and turnips", "lettuce": "Lettuce and chicory", "apples": "Apples",
          "oranges": "Oranges", "peaches": "Peaches and nectarines", "strawberries": "Strawberries",
          "blueberries": "Blueberries", "raspberries": "Raspberries"}


def file_name(crop):
    """'pearl millet' -> 'india_pearl_millet', the name to pass to crop_model functions."""
    return "india_" + crop.replace(" ", "_")


def download(url, name):
    path = RAW_DIR / name
    if not path.exists():
        print(f"Downloading {name}")
        resp = requests.get(url, timeout=300)
        resp.raise_for_status()
        path.write_bytes(resp.content)
    return path


# ----------------------------- district locations -----------------------------

def read_dbf(raw):
    """Rows of a dBase attribute table as dictionaries of text."""
    count, header, size = struct.unpack("<IHH", raw[4:12])
    fields, pos = [], 32
    while raw[pos] != 0x0D:
        fields.append((raw[pos:pos + 11].split(b"\0")[0].decode(), raw[pos + 16]))
        pos += 32
    rows = []
    for i in range(count):
        pos, row = header + i * size + 1, {}
        for name, width in fields:
            row[name] = raw[pos:pos + width].decode("utf8", "replace").strip()
            pos += width
        rows.append(row)
    return rows


def ring_centroid(points):
    """Signed area and centroid of a closed ring."""
    area = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        cross = x0 * y1 - x1 * y0
        area += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    return (area / 2, cx / (3 * area), cy / (3 * area)) if area else (0.0, *points[0])


def read_polygons(raw):
    """The rings of every polygon in a shapefile, each a list of (lon, lat)."""
    out, pos = [], 100
    while pos < len(raw):
        length = struct.unpack(">i", raw[pos + 4:pos + 8])[0] * 2
        rec = raw[pos + 8:pos + 8 + length]
        parts, count = struct.unpack("<2i", rec[36:44])
        starts = list(struct.unpack(f"<{parts}i", rec[44:44 + 4 * parts])) + [count]
        xy = struct.unpack(f"<{2 * count}d", rec[44 + 4 * parts:44 + 4 * parts + 16 * count])
        points = list(zip(xy[::2], xy[1::2]))
        out.append([points[a:b] for a, b in zip(starts, starts[1:])])
        pos += 8 + length
    return out


def centroid(rings):
    """(lat, lon) of a polygon's largest ring."""
    _, lon, lat = max(map(ring_centroid, rings), key=lambda r: abs(r[0]))
    return round(lat, 3), round(lon, 3)


def district_shapes():
    """Names and rings of the districts in the boundary file."""
    with zipfile.ZipFile(download(FIGSHARE + SHAPE_FILE, "icrisat_districts.zip")) as z:
        return read_dbf(z.read("dld_modified_2.dbf")), read_polygons(z.read("dld_modified_2.shp"))


def match_districts(districts):
    """Add lat, lon and boundary number to each ICRISAT district by matching its name within its state."""
    rows, polygons = district_shapes()
    clean = lambda s: re.sub("[^a-z]", "", re.sub(r"\(.*?\)|/.*", "", s.lower()))  # noqa: E731
    known = {}
    for number, (row, rings) in enumerate(zip(rows, polygons)):
        known.setdefault(clean(row["NAME1"]), {})[clean(row["NAME2"])] = (*centroid(rings), number)
    found = []
    for d in districts.itertuples():
        names = known.get(clean(d.state), {})
        close = difflib.get_close_matches(clean(d.county), names, 1, 0.75)
        found.append(names[close[0]] if close else (None, None, None))
    return districts.assign(lat=[f[0] for f in found], lon=[f[1] for f in found], shape=[f[2] for f in found])


# ----------------------------- NASA POWER weather -----------------------------

def fetch_power(lat, lon, end):
    params = {"parameters": ",".join(POWER_VARS), "community": "AG", "latitude": lat, "longitude": lon,
              "start": FIRST_YEAR, "end": end, "format": "JSON"}
    for attempt in range(5):
        try:
            resp = requests.get(POWER_URL, params=params, timeout=90)
            if resp.ok:
                break
        except requests.RequestException:
            pass
        time.sleep(3 * 2 ** attempt)
    else:
        raise RuntimeError(f"NASA POWER did not answer for {lat}, {lon}")
    values = resp.json()["properties"]["parameter"]
    rows = []
    for period in values["T2M"]:
        year, month = int(period[:4]), int(period[4:])
        if month > 12 or values["T2M"][period] == -999:  # month 13 is the annual mean
            continue
        row = {"year": year, "month": month, **{name: values[var][period] for var, name in POWER_VARS.items()}}
        row["pcpn"] *= calendar.monthrange(year, month)[1]  # mm/day -> mm/month
        rows.append(row)
    return pd.DataFrame(rows)


def load_power(districts, end):
    """Monthly weather per district, cached in data/raw; only missing districts are fetched."""
    path = RAW_DIR / f"nasa_power_india_{end}.csv"
    have = pd.read_csv(path, dtype={"fips": str}) if path.exists() else pd.DataFrame(columns=["fips"])
    todo = districts[~districts["fips"].isin(have["fips"])]
    for i in range(0, len(todo), 40):
        batch = todo.iloc[i:i + 40]
        with ThreadPoolExecutor(5) as pool:
            parts = list(pool.map(lambda d: fetch_power(d.lat, d.lon, end).assign(fips=d.fips), batch.itertuples()))
        have = pd.concat(([have] if len(have) else []) + parts, ignore_index=True)
        have.to_csv(path, index=False)
        print(f"  NASA POWER: {min(i + 40, len(todo))} of {len(todo)} districts", flush=True)
    return have


def season_weather(long, season):
    """One row per district and harvest year; same column names as data_prep.season_weather."""
    first, last = season
    wraps = first > last
    keep = (long["month"] >= first) | (long["month"] <= last) if wraps else long["month"].between(first, last)
    df = long[keep].copy()
    previous = df["month"] >= first if wraps else pd.Series(False, index=df.index)
    df["year"] += previous.astype(int)
    df["period"] = previous.map({True: "p", False: "m"}) + df["month"].astype(int).map("{:02d}".format)
    wide = df.pivot_table(index=["fips", "year"], columns="period", values=list(POWER_VARS.values()))
    wide.columns = [f"{var}_{period}" for var, period in wide.columns]
    return wide.dropna().reset_index()


# ----------------------------- FAOSTAT national yields -----------------------------

def national_yields():
    path = download(FAO_URL, "faostat_crops.zip")
    wanted = {("India", s["fao"]): c for c, s in INDIA_CROPS.items() if s["fao"]}
    wanted |= {("United States of America", item): c for c, item in US_FAO.items()}
    parts = []
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if "All_Data" in n and n.endswith(".csv"))
        for chunk in pd.read_csv(z.open(name), encoding="utf-8", encoding_errors="replace", chunksize=1_000_000,
                                 usecols=["Area", "Item", "Element", "Year", "Unit", "Value", "Flag"]):
            chunk = chunk[(chunk["Element"] == "Yield") & chunk["Area"].isin(["India", "United States of America"])]
            chunk = chunk.assign(crop=[wanted.get(k) for k in zip(chunk["Area"], chunk["Item"])])
            parts.append(chunk.dropna(subset=["crop"]))
    df = pd.concat(parts)
    df["country"] = df["Area"].map({"India": "india", "United States of America": "us"})
    df = df.rename(columns={"Year": "year", "Value": "yield", "Unit": "unit", "Flag": "flag"})
    return df[["country", "crop", "year", "yield", "unit", "flag"]].sort_values(["country", "crop", "year"])


# ----------------------------- main -----------------------------

def main():
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

    national = national_yields()
    national.to_csv(PROCESSED_DIR / "national_yields.csv", index=False)
    print(f"National yields: {len(national)} rows to {national['year'].max()}")

    raw = pd.read_csv(download(FIGSHARE + YIELD_FILE, "icrisat_yield.csv"))
    raw["fips"] = "IN" + raw["Dist.Code"].astype(str).str.zfill(3)
    raw = raw.rename(columns={"State.Name": "state", "Dist.Name": "county", "Year": "year"})
    districts = match_districts(raw[["fips", "county", "state"]].drop_duplicates("fips"))
    for d in districts[districts["lat"].isna()].itertuples():
        print(f"  no location found for {d.county}, {d.state}; dropped")
    districts = districts.dropna(subset=["lat"])
    districts.to_csv(PROCESSED_DIR / "india_districts.csv", index=False)
    weather = load_power(districts, 2025)

    for crop, spec in INDIA_CROPS.items():
        col = spec["column"]
        df = raw[["fips", "county", "state", "year"]].copy()
        area, production = raw[f"{col}.AREA..1000.ha."], raw[f"{col}.PRODUCTION..1000.tons."]
        ok = (area >= MIN_AREA) & (production > 0)  # -1 marks missing values
        df["yield"] = (production / area * 1000).round(1)
        df = df[ok]
        if spec["season"][0] > spec["season"][1]:
            df["year"] += 1
        df = df.assign(crop=crop, level="district", unit="KG / HA", estimate="final", series=f"ICRISAT {col}")
        merged = df.merge(season_weather(weather, spec["season"]), on=["fips", "year"])
        merged.to_csv(PROCESSED_DIR / f"{file_name(crop)}_yield_weather.csv", index=False)
        print(f"  {crop}: {len(merged):,} rows, {merged['fips'].nunique()} districts, "
              f"{merged['year'].min()}-{merged['year'].max()}")


if __name__ == "__main__":
    main()
