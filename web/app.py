"""Agri Forecast website: Flask app for the US and India, deployable on Vercel's free plan.

Historical results come from stats/ (precomputed by src/build_web_data.py). The 7-day weather is fetched
live from Open-Meteo, and US weather alerts from the National Weather Service. Neither needs a key.

Run locally:  python web/app.py    then open http://localhost:5001
"""
import json
import math
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

import requests
from flask import Flask, abort, jsonify, render_template, request

STATS = Path(__file__).parent / "stats"
COUNTRIES = ("us", "india")
HEADERS = {"User-Agent": "agri-forecast"}
TIMEOUT = 8

app = Flask(__name__, static_folder="public", static_url_path="")
app.json.sort_keys = False  # keep crops in the order the data files list them


@lru_cache(maxsize=32)
def read(country, name):
    return json.loads((STATS / country / f"{name}.json").read_text(encoding="utf-8"))


def find_place():
    """The country index, state file and place named in the query string, or a 404."""
    country, state, place = (request.args.get(k, "") for k in ("country", "state", "place"))
    if country not in COUNTRIES or state not in read(country, "index")["states"]:
        abort(404)
    data = read(country, state)
    if place not in data["places"]:
        abort(404)
    return country, read(country, "index"), data, data["places"][place]


def cached(payload, seconds):
    """JSON that Vercel's CDN may keep for a while, so most visits don't run the function."""
    response = jsonify(payload)
    response.headers["Cache-Control"] = f"public, max-age=0, s-maxage={seconds}"
    return response


def score(climate, spec, ph, irrigated):
    """Match of one crop to a place, the same formula as CropModel.recommend: climate fit x soil pH fit."""
    temp, rain, cold = climate
    good = spec["climate"]
    if irrigated:
        rain = max(rain, good["rain_mean"])  # irrigation makes up for missing rain
    z = ((temp - good["temp_mean"]) / good["temp_std"]) ** 2 + ((rain - good["rain_mean"]) / good["rain_std"]) ** 2
    if cold < good["cold_mean"]:
        z += ((cold - good["cold_mean"]) / good["cold_std"]) ** 2
    low, high = spec["ph"]
    gap = max(low - ph, ph - high, 0)
    return math.exp(-0.5 * z) * math.exp(-(gap / 0.5) ** 2)


@app.get("/")
def home():
    return render_template("index.html")


@app.get("/how-it-works")
def how_it_works():
    return render_template("how.html")


@app.get("/api/country/<country>")
def country_data(country):
    if country not in COUNTRIES:
        abort(404)
    return cached(read(country, "index"), 86400)


@app.get("/api/map/<country>")
def map_data(country):
    if country not in COUNTRIES:
        abort(404)
    return cached(read(country, "map"), 86400)


@app.get("/api/nutrition")
def nutrition():
    return cached(json.loads((STATS / "nutrition.json").read_text(encoding="utf-8")), 86400)


@app.get("/api/nearest")
def nearest():
    """The place whose centre is closest to a position, or null when it is over 150 km away."""
    country = request.args.get("country", "")
    lat, lon = request.args.get("lat", type=float), request.args.get("lon", type=float)
    if country not in COUNTRIES or lat is None or lon is None or not (abs(lat) <= 90 and abs(lon) <= 180):
        abort(400)
    best = min(read(country, "centers"), key=lambda c: distance_km(lat, lon, c[1], c[2]))
    near = distance_km(lat, lon, best[1], best[2]) <= 150
    response = jsonify({"place": best[0] if near else None})
    response.headers["Cache-Control"] = "no-store"  # it is about someone's location
    return response


def distance_km(lat1, lon1, lat2, lon2):
    x = math.radians(lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2))
    return 6371 * math.hypot(x, math.radians(lat2 - lat1))


@app.get("/api/place")
def place_data():
    """Ranked crops for a place, with its own yields or, where it has none, its state's or country's average.

    US crops are ranked by climate and soil match. That score barely tracks yield across Indian districts
    (rank correlation mostly under 0.2, against 0.45-0.51 for US corn and wheat), so Indian crops are ranked
    by the district's own recent yield compared with the average district.
    """
    country, index, state, place = find_place()
    try:
        ph = float(request.args.get("ph", 6.5))
    except ValueError:
        abort(400)
    if not 3 <= ph <= 10:
        abort(400)
    irrigated = request.args.get("irrigated") == "1"
    predicted = read(country, "forecast") if country == "us" else {}
    crops = []
    for crop, spec in index["crops"].items():
        own, in_state = place["crops"].get(crop), state["crops"].get(crop)
        source = own or in_state or spec
        if country == "us":
            rank = round(score(place["climate"][crop], spec, ph, irrigated), 4)
        else:  # yield relative to the average district; None if not grown here in the latest 5 years of data
            recent = own and own["expected"][2] >= spec["expected"][1]
            rank = round(own["expected"][0] / spec["expected"][0], 3) if recent else None
        crops.append({"crop": crop, "score": rank,
                      "expected": source["expected"], "basis": "place" if own else "state" if in_state else "country",
                      "yields": source.get("yields") or [], "climate": place["climate"][crop],
                      "forecast": forecast_for(predicted.get(crop), request.args["place"])})
    crops.sort(key=lambda c: -1 if c["score"] is None else c["score"], reverse=True)
    return cached({"name": place["name"], "crops": crops}, 86400)


def forecast_for(model, place):
    """The model's yield for its forecast year with the likely range, or None where it has no prediction."""
    if not model or place not in model["places"]:
        return None
    value, low, high, trend, effect, reasons = model["places"][place]
    return {"year": model["year"], "yield": value, "low": low, "high": high, "mape": model["mape"], "trend": trend, "effect": effect,
            "reasons": [{"variable": model["columns"][i][0], "month": model["columns"][i][1], "effect": part, "difference": diff}
                        for i, part, diff in reasons]}


def forecast(place):
    params = {"latitude": place["lat"], "longitude": place["lon"], "timezone": "auto", "forecast_days": 7,
              "current": "temperature_2m,relative_humidity_2m",
              "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum"}
    resp = requests.get("https://api.open-meteo.com/v1/forecast", params=params, headers=HEADERS, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()


def us_alerts(place):
    try:
        resp = requests.get("https://api.weather.gov/alerts/active", headers=HEADERS, timeout=TIMEOUT,
                            params={"point": f"{place['lat']:.4f},{place['lon']:.4f}"})
        resp.raise_for_status()
        return sorted({f["properties"]["event"] for f in resp.json()["features"]})
    except (requests.RequestException, KeyError, ValueError):
        return None  # unknown, which the page must not show as "no alerts"


@app.get("/api/weather")
def weather():
    country, _, _, place = find_place()
    with ThreadPoolExecutor(2) as pool:
        alerts = pool.submit(us_alerts, place) if country == "us" else None
        try:
            data = forecast(place)
            days = data["daily"]
            payload = {
                "now": {"temp": data["current"]["temperature_2m"], "humidity": data["current"]["relative_humidity_2m"],
                        "time": data["current"]["time"]},
                "days": [{"date": d, "high": hi, "low": lo, "rain": rain} for d, hi, lo, rain in
                         zip(days["time"], days["temperature_2m_max"], days["temperature_2m_min"], days["precipitation_sum"])]}
        except (requests.RequestException, KeyError, ValueError):
            return jsonify({"error": "The weather service is not responding."}), 502
        payload["alerts"] = alerts.result() if alerts else None
    return cached(payload, 1800)


if __name__ == "__main__":
    app.run(port=5001)
