"""Nutrition facts for each crop, from USDA FoodData Central (SR Legacy, public domain).

Writes web/stats/nutrition.json: {crop: {food, serving, grams, kcal, percent}}, per 100 g of the food,
where percent is the share of the FDA daily value. Run: python src/nutrition.py
"""
import csv
import io
import json
import zipfile
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
URL = "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip"
RAW = ROOT / "data" / "raw" / "usda_sr_legacy.zip"
OUT = ROOT / "web" / "stats" / "nutrition.json"

# crop: (USDA food id, name shown, serving, grams in it). Fruit and vegetable servings are USDA portions;
# dry grains and beans use 50 g before cooking. Cotton is not a food.
FOODS = {
    "corn": ("170288", "dried corn grain", "a 50 g dry portion", 50),
    "wheat": ("168890", "whole wheat grain", "a 50 g dry portion", 50),
    "sugarbeets": ("169655", "white sugar, made from the beets", "1 teaspoon", 4.2),
    "sugarcane": ("169655", "white sugar, made from the cane", "1 teaspoon", 4.2),
    "carrots": ("170393", "raw carrot", "1 medium carrot", 61),
    "lettuce": ("169248", "raw iceberg lettuce", "1 cup, shredded", 72),
    "apples": ("171688", "raw apple with skin", "1 medium apple", 182),
    "oranges": ("169097", "raw orange", "1 medium orange", 131),
    "peaches": ("169928", "raw peach", "1 medium peach", 150),
    "strawberries": ("167762", "raw strawberries", "1 cup, whole", 144),
    "blueberries": ("171711", "raw blueberries", "1 cup", 148),
    "raspberries": ("167755", "raw raspberries", "1 cup", 123),
    "rice": ("169756", "white rice, uncooked", "a 50 g dry portion", 50),
    "soybean": ("174270", "dried soybeans", "a 50 g dry portion", 50),
    "groundnut": ("172430", "raw peanuts", "1 ounce", 28.35),
    "pearl millet": ("169702", "millet grain (USDA does not list pearl millet separately)", "a 50 g dry portion", 50),
    "sorghum": ("169716", "sorghum grain", "a 50 g dry portion", 50),
    "chickpea": ("173756", "dried chickpeas", "a 50 g dry portion", 50),
    "mustard": ("170929", "ground mustard seed", "1 teaspoon", 2),
}
FOODS["maize"] = FOODS["corn"]

# nutrient: (USDA nutrient id, FDA daily value for adults, in the unit USDA uses)
DAILY = {
    "Protein": ("1003", 50), "Fiber": ("1079", 28), "Iron": ("1089", 18), "Calcium": ("1087", 1300),
    "Magnesium": ("1090", 420), "Potassium": ("1092", 4700), "Zinc": ("1095", 11), "Vitamin A": ("1106", 900),
    "Vitamin C": ("1162", 90), "Vitamin K": ("1185", 120), "Folate": ("1177", 400), "Vitamin B6": ("1175", 1.7),
}
ENERGY = "1008"


def rows(archive, name):
    member = next(n for n in archive.namelist() if n.endswith("/" + name))
    with archive.open(member) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8"))


def facts(amounts):
    """Calories and percent of daily value in 100 g; nutrients USDA did not measure are left out."""
    return {"kcal": amounts[ENERGY],
            "percent": {n: round(amounts[i] / daily * 100, 2) for n, (i, daily) in DAILY.items() if i in amounts}}


def main():
    if not RAW.exists():
        resp = requests.get(URL, timeout=300)
        resp.raise_for_status()
        RAW.parent.mkdir(parents=True, exist_ok=True)
        RAW.write_bytes(resp.content)
    ids, amounts = {f[0] for f in FOODS.values()}, {}
    with zipfile.ZipFile(RAW) as archive:
        for r in rows(archive, "food_nutrient.csv"):
            if r["fdc_id"] in ids:
                amounts.setdefault(r["fdc_id"], {})[r["nutrient_id"]] = float(r["amount"])
    result = {crop: {"food": food, "serving": serving, "grams": grams, **facts(amounts[i])}
              for crop, (i, food, serving, grams) in FOODS.items()}
    OUT.write_text(json.dumps(result, indent=1) + "\n")
    print(f"{len(result)} crops written to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
