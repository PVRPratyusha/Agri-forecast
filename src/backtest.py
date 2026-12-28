"""Year-by-year backtest of the yield forecast, printed as Markdown tables.

Every test year is forecast from earlier years only and compared with two baselines
(see crop_model.backtest). Needs the files data_prep.py writes to data/processed/.

Usage:
    python src/backtest.py                               # corn and wheat, 2010 onward
    python src/backtest.py --crops corn --first-year 2000
"""
import argparse

from crop_model import BACKTEST_METHODS, backtest
from data_prep import CROPS


def report(crop, first_year):
    result = backtest(crop, first_year)
    if result is None:
        print(f"\n## {crop}: no data, or too few earlier years to test")
        return
    by_year, overall = result["by_year"], result["overall"]
    header = "".join(f" {name} MAE | {name} MAPE |" for name in BACKTEST_METHODS.values())
    print(f"\n## {crop} ({result['unit'].lower()})\n")
    print(f"| Year | Forecasts |{header}")
    print("|---|---|" + "---|---|" * len(BACKTEST_METHODS))
    rows = [(str(int(r["year"])), int(r["n"]), r) for r in by_year.to_dict("records")]
    for label, n, r in rows + [("**All**", len(result["predictions"]), overall)]:
        print(f"| {label} | {n:,} |" + "".join(f" {r[f'{m}_mae']:.2f} | {r[f'{m}_mape']:.1f}% |" for m in BACKTEST_METHODS))
    wins = int((by_year["weather_mape"] < by_year["trend_mape"]).sum())
    print(f"\nWeather beat trend-only on MAPE in {wins} of {len(by_year)} years.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--crops", nargs="+", choices=list(CROPS), default=["corn", "wheat"])
    parser.add_argument("--first-year", type=int, default=2010)
    args = parser.parse_args()
    for crop in args.crops:
        report(crop, args.first_year)


if __name__ == "__main__":
    main()
