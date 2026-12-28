"""Writes corn_yield_weather.csv: synthetic data for the tests, not real yields.

3 counties x 15 years. Each county has its own upward trend, and July temperature is the only weather
that moves yield: -6% per +1 deg C. Run `python tests/fixtures/make_fixture.py` to regenerate it.
"""
from pathlib import Path

import numpy as np
import pandas as pd

JULY_EFFECT = -0.06
COUNTIES = {"19001": ("ALPHA", "IA", 120.0, 2.0), "19003": ("BETA", "IA", 100.0, 1.5), "17001": ("GAMMA", "IL", 140.0, 2.5)}


def build():
    rng = np.random.default_rng(7)
    rows = []
    for fips, (county, state, base, slope) in COUNTIES.items():
        for i, year in enumerate(range(2001, 2016)):
            temp = {m: rng.normal(0, 1.2) for m in range(4, 10)}
            rain = {m: rng.normal(0, 20) for m in range(4, 10)}
            value = (base + slope * i) * (1 + JULY_EFFECT * temp[7] + rng.normal(0, 0.01))
            rows.append({"crop": "corn", "level": "county", "fips": fips, "county": county, "state": state,
                         "year": year, "yield": round(value, 1), "unit": "BU / ACRE", "estimate": "final",
                         "series": "SYNTHETIC",
                         **{f"tavg_m{m:02d}": round(20 + temp[m], 2) for m in temp},
                         **{f"tmin_m{m:02d}": round(14 + temp[m], 2) for m in temp},
                         **{f"pcpn_m{m:02d}": round(90 + rain[m], 1) for m in rain}})
    return pd.DataFrame(rows)


if __name__ == "__main__":
    build().to_csv(Path(__file__).with_name("corn_yield_weather.csv"), index=False)
