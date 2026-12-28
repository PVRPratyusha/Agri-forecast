import numpy as np
import pandas as pd
import pytest
from scipy import stats

import crop_model as cm


# --- weather_drivers ---

def test_detrended_anomaly_averages_zero_per_county(corn):
    trends = cm.fit_trends(corn, "fips")
    assert trends["slope"].min() > 0  # the fixture's yields trend upward
    corn["anomaly"] = cm.yield_anomaly(corn, "fips", trends)
    assert corn["anomaly"].std() > 3  # there is variation left to explain
    assert corn.groupby("fips")["anomaly"].mean().abs().max() < 0.2


def test_weather_drivers_finds_the_planted_month(processed):
    drivers = cm.weather_drivers("corn")["drivers"]
    top = drivers.iloc[0]
    assert (top["variable"], top["month"]) == ("temperature", "July")
    # Planted effect: -6% per +1 deg C. Each county's fitted trend absorbs a little of it over only 15 years
    assert top["effect"] == pytest.approx(-6, abs=0.5)
    assert top["ci_low"] < top["effect"] < top["ci_high"] < 0
    assert list(drivers.loc[drivers["significant"], "column"]) == ["tavg_m07"]


def test_confidence_interval_and_correction(processed):
    d = cm.weather_drivers("corn")["drivers"]
    np.testing.assert_allclose((d["ci_low"] + d["ci_high"]) / 2, d["effect"])
    # Benjamini-Hochberg by hand: p x tests / rank, made monotone from the largest p down
    p = np.sort(d["p"].to_numpy())
    by_hand = np.minimum.accumulate((p * len(p) / np.arange(1, len(p) + 1))[::-1])[::-1]
    np.testing.assert_allclose(np.sort(d["p_adj"]), np.minimum(by_hand, 1))


def test_season_effects_uses_only_corrected_drivers():
    base = {"variable": "temperature", "month": "July", "effect": -5.0, "low": -3.0, "high": 3.0, "p": 0.009}
    drivers = {"drivers": pd.DataFrame([{**base, "period": "m07", "significant": True},
                                        {**base, "period": "m08", "significant": False}])}
    monthly = pd.DataFrame([{"year": y, "month": m, "temp": 20.0 + (y == 2015), "rain": 90.0}
                            for y in range(2005, 2016) for m in (7, 8)])
    effects = cm.season_effects(drivers, monthly, 2015, pd.Timestamp("2015-04-15").date())
    assert [e["period"] for e in effects] == ["m07"]
    assert effects[0]["expected_effect"] == pytest.approx(-5.0)


def test_placeholder_zero_yields_are_ignored(processed, corn):
    before = cm.weather_drivers("corn")
    zero = corn.iloc[[0]].assign(year=2016, **{"yield": 0.0})
    pd.concat([corn, zero]).to_csv(processed / "corn_yield_weather.csv", index=False)
    after = cm.weather_drivers("corn")
    pd.testing.assert_frame_equal(before["drivers"], after["drivers"])


# --- recommend ---

CLIMATES = {"corn": (19, 95, 4), "wheat": (9, 50, -8), "oranges": (22, 110, 10)}


@pytest.mark.parametrize("best", CLIMATES)
def test_recommend_ranks_the_perfect_climate_first(best):
    rng = np.random.default_rng(0)
    data = pd.concat([pd.DataFrame({"crop": crop, "year": 2000 + np.arange(60) % 10, "yield": rng.normal(100, 5, 60),
                                    "temp": rng.normal(t, 1, 60), "rain": rng.normal(r, 8, 60),
                                    "cold": rng.normal(c, 1, 60)}) for crop, (t, r, c) in CLIMATES.items()])
    model = cm.CropModel(data)
    s = model.stats.loc[best]
    climate = {"temp": s["temp_mean"], "rain": s["rain_mean"], "cold": s["cold_mean"]}
    ranked = model.recommend({crop: climate for crop in CLIMATES}, ph=6.5, irrigated=False)
    assert ranked.iloc[0]["crop"] == best
    assert ranked.iloc[0]["score"] == pytest.approx(1.0)


# --- expected_yield ---

def test_expected_yield_falls_back_county_state_us(corn):
    def last5(rows):
        return rows[rows["year"] > 2010]["yield"].mean()

    county = cm.expected_yield(corn, "corn", "19001", "IA")
    assert county["basis"] == "your county" and county["years"] == (2011, 2015)
    assert county["yield"] == pytest.approx(last5(corn[corn["fips"] == "19001"]))

    state = cm.expected_yield(corn, "corn", "19999", "IA")
    assert state["basis"] == "IA"
    assert state["yield"] == pytest.approx(last5(corn[corn["state"] == "IA"]))

    us = cm.expected_yield(corn, "corn", "48001", "TX")
    assert us["basis"] == "US locations"
    assert us["yield"] == pytest.approx(last5(corn))

    assert cm.expected_yield(corn, "wheat", "19001", "IA") is None


# --- backtest ---

def test_backtest_weather_beats_trend_when_weather_matters(processed):
    result = cm.backtest("corn", 2012)
    assert list(result["by_year"]["year"]) == [2012, 2013, 2014, 2015]
    assert result["overall"]["weather_mape"] < result["overall"]["trend_mape"] / 2


def test_backtest_never_sees_the_test_year_or_later(processed, corn):
    before = cm.backtest("corn", 2013)["predictions"]
    changed = corn.copy()
    changed["yield"] = changed["yield"].astype(float)
    weather = [c for c in corn.columns if c.startswith(("tavg_", "pcpn_"))]
    changed.loc[changed["year"] >= 2013, "yield"] *= 3
    changed.loc[changed["year"] > 2013, weather] += 50
    changed.to_csv(processed / "corn_yield_weather.csv", index=False)
    after = cm.backtest("corn", 2013)["predictions"]

    forecasts = list(cm.BACKTEST_METHODS)
    first = lambda p: p.loc[p["year"] == 2013, forecasts].reset_index(drop=True)  # noqa: E731
    assert len(first(before)) == 3
    pd.testing.assert_frame_equal(first(before), first(after))


def test_backtest_average_baseline_matches_expected_yield(processed, corn):
    # A gap in one county's record checks that both use the last 5 years up to its latest record
    corn = corn[~((corn["fips"] == "19003") & corn["year"].isin([2012, 2013]))]
    corn.to_csv(processed / "corn_yield_weather.csv", index=False)
    for row in cm.backtest("corn", 2012)["predictions"].itertuples():
        expected = cm.expected_yield(corn[corn["year"] < row.year], "corn", row.location, row.state)
        assert expected["basis"] == "your county"
        assert row.average == pytest.approx(expected["yield"])


def test_backtest_without_enough_history(processed):
    assert cm.backtest("corn", 2016) is None
    assert cm.backtest("wheat") is None
