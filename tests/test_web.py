import json
import sys
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "web"))

import app as web  # noqa: E402
import build_web_data as build  # noqa: E402
import crop_model as cm  # noqa: E402
import india  # noqa: E402
import nutrition  # noqa: E402

LUDHIANA = {"country": "india", "state": "Punjab", "place": "IN171"}


@pytest.fixture
def client():
    return web.app.test_client()


@pytest.mark.parametrize("country", web.COUNTRIES)
@pytest.mark.parametrize("ph,irrigated", [(6.5, False), (5.0, True)])
def test_site_scores_match_the_crop_model(country, ph, irrigated, monkeypatch):
    """web/app.py repeats the formula of CropModel.recommend without pandas; both must agree."""
    index = web.read(country, "index")
    monkeypatch.setattr(cm, "PH_RANGE", {c: s["ph"] for c, s in index["crops"].items()})
    model = object.__new__(cm.CropModel)
    model.stats = pd.DataFrame({c: s["climate"] for c, s in index["crops"].items()}).T
    state = web.read(country, next(iter(index["states"])))
    for place in list(state["places"].values())[:5]:
        climate = {c: dict(zip(("temp", "rain", "cold"), v)) for c, v in place["climate"].items()}
        for row in model.recommend(climate, ph, irrigated).itertuples():
            assert web.score(place["climate"][row.crop], index["crops"][row.crop], ph, irrigated) == pytest.approx(row.score)


def test_place_api_ranks_crops_and_falls_back(client):
    data = client.get("/api/place", query_string=LUDHIANA).get_json()
    grown = [c["score"] for c in data["crops"] if c["score"] is not None]
    assert data["name"] == "Ludhiana" and grown == sorted(grown, reverse=True)
    assert [c["score"] for c in data["crops"]] == grown + [None] * (len(data["crops"]) - len(grown))
    assert data["crops"][0]["crop"] in ("wheat", "rice", "maize")  # Punjab's main crops
    assert next(c for c in data["crops"] if c["crop"] == "pearl millet")["score"] is None  # last grown in 1981
    wheat = next(c for c in data["crops"] if c["crop"] == "wheat")
    assert wheat["basis"] == "place" and wheat["yields"][-1][0] == 2018
    us = client.get("/api/place", query_string={"country": "us", "state": "IA", "place": "19169"}).get_json()
    assert {c["crop"]: c["basis"] for c in us["crops"]}["oranges"] == "country"


@pytest.mark.parametrize("query,code", [
    ({**LUDHIANA, "state": "../us/IA"}, 404), ({**LUDHIANA, "country": "x"}, 404), ({**LUDHIANA, "place": "x"}, 404),
    ({**LUDHIANA, "ph": "abc"}, 400), ({**LUDHIANA, "ph": "nan"}, 400), ({}, 404)])
def test_bad_requests_are_rejected(client, query, code):
    assert client.get("/api/place", query_string=query).status_code == code


def test_weather_failure_is_reported(client, monkeypatch):
    def down(*args, **kwargs):
        raise web.requests.ConnectionError
    monkeypatch.setattr(web.requests, "get", down)
    assert client.get("/api/weather", query_string=LUDHIANA).status_code == 502


def test_pages_and_static_files(client):
    for path in ("/", "/how-it-works", "/app.js", "/style.css", "/crops.svg", "/icons.svg", "/api/country/india", "/api/map/us", "/api/nutrition"):
        assert client.get(path).status_code == 200


def test_every_state_in_the_index_has_a_valid_file():
    for country in web.COUNTRIES:
        for code, state in web.read(country, "index")["states"].items():
            data = json.loads((web.STATS / country / f"{code}.json").read_text())
            assert {p[0] for p in state["places"]} == set(data["places"])


def test_season_climates_matches_the_app(monkeypatch):
    rows = [{"fips": f, "year": y, "month": m, "temp": m + y % 7 + len(f), "rain": m * 3 + y % 5, "cold": -m + y % 3}
            for f in ("a", "bb") for y in range(2005, 2021) for m in range(1, 13)][:-3]  # last season incomplete
    monthly = pd.DataFrame(rows)
    for season in ((4, 9), (11, 3)):
        fast = build.season_climates(monthly, season)
        for fips, group in monthly.groupby("fips"):
            slow = cm.season_climate(group, season)
            assert fast.loc[fips].to_dict() == pytest.approx({k: slow[k] for k in ("temp", "rain", "cold")})


def test_india_winter_crops_use_the_previous_autumn():
    long = pd.DataFrame([{"fips": "IN001", "year": y, "month": m, "tavg": y * 100 + m, "tmin": 0, "pcpn": 0}
                         for y in (2000, 2001) for m in range(1, 13)])
    row = india.season_weather(long, (11, 3)).set_index("year").loc[2001]
    assert row["tavg_p11"] == 200011 and row["tavg_m03"] == 200103


def test_nearest_place(client):
    def near(country, lat, lon):
        return client.get("/api/nearest", query_string={"country": country, "lat": lat, "lon": lon})
    assert near("india", 30.9, 75.86).get_json()["place"] == "IN171"  # Ludhiana
    assert near("us", 42.03, -93.62).get_json()["place"] == "19169"  # Ames, in Story County
    assert near("india", 42.03, -93.62).get_json()["place"] is None
    assert near("us", "nan", 0).status_code == 400


def test_map_values_match_the_place_page(client):
    for country in web.COUNTRIES:
        # Read both through the API: the order of crops must survive the trip to the browser
        shown_map = client.get(f"/api/map/{country}").get_json()
        crops, places = shown_map["crops"], shown_map["places"]
        assert crops == list(client.get(f"/api/country/{country}").get_json()["crops"])
        spec = web.read(country, "index")["crops"]
        for place in list(places)[::400]:
            data = client.get("/api/place", query_string={"country": country, "state": places[place][1], "place": place})
            for c in data.get_json()["crops"]:
                if country == "us" and not spec[c["crop"]]["ph"][0] <= 6.5 <= spec[c["crop"]]["ph"][1]:
                    continue  # the page lowers the map value for soil pH itself
                shown = places[place][3][crops.index(c["crop"])]
                assert shown == (None if c["score"] is None else pytest.approx(c["score"], abs=0.006))


def test_every_crop_has_a_picture_and_nutrition_facts(client):
    pictures, food = client.get("/crops.svg").get_data(as_text=True), client.get("/api/nutrition").get_json()
    for country in web.COUNTRIES:
        for crop in web.read(country, "index")["crops"]:
            assert f'id="{"corn" if crop == "maize" else crop.replace(" ", "-")}"' in pictures
            assert crop == "cotton" or (food[crop]["kcal"] > 0 and food[crop]["grams"] > 0)


def test_nutrition_is_a_share_of_the_daily_value():
    facts = nutrition.facts({"1008": 47.0, "1162": 45.0, "1003": 5.0})
    assert facts == {"kcal": 47.0, "percent": {"Protein": 10.0, "Vitamin C": 50.0}}  # unmeasured nutrients are left out


def test_yield_comparison_covers_every_crop():
    """Each crop needs state and country yields for the same latest years, so no comparison is empty."""
    for country in web.COUNTRIES:
        index = web.read(country, "index")
        for crop, spec in index["crops"].items():
            latest = spec["average"][-1][0]
            assert latest == spec["expected"][2] and spec["average"][0][0] <= latest - 9, crop
            assert set(spec["states"]) & set(index["states"]) and any(s[-1][0] == latest for s in spec["states"].values()), crop
            assert len(spec["national"]) > 1 or crop == "pearl millet"  # FAOSTAT has no pearl millet series


def test_yearly_average_is_per_year():
    rows = pd.DataFrame({"year": [2020, 2020, 2021], "yield": [10.0, 20.0, 40.0]})
    assert build.yearly(rows) == [[2020, 15.0], [2021, 40.0]]


def test_forecast_reaches_the_place_page(client):
    model = web.read("us", "forecast")
    data = client.get("/api/place", query_string={"country": "us", "state": "IA", "place": "19169"}).get_json()
    found = {c["crop"]: c["forecast"] for c in data["crops"]}
    corn = found["corn"]
    assert [corn["yield"], corn["low"], corn["high"], corn["trend"], corn["effect"]] == model["corn"]["places"]["19169"][:5]
    assert corn["yield"] == pytest.approx(corn["trend"] * (1 + corn["effect"] / 100), abs=0.3) and len(corn["reasons"]) == 4
    assert found["oranges"] is None
    for crop in model.values():
        assert crop["year"] == 2026 and all(low < value < high for value, low, high, *_ in crop["places"].values())
    india = client.get("/api/place", query_string=LUDHIANA).get_json()
    assert all(c["forecast"] is None for c in india["crops"])
