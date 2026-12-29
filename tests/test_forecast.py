import numpy as np
import pandas as pd
import pytest
from sklearn.linear_model import LinearRegression

import crop_model as cm
import forecast


def test_metrics_on_known_values():
    m = forecast.metrics([100, 200], [110, 180])
    assert m["MAE"] == 15 and m["MAPE"] == pytest.approx(10)
    assert m["RMSE"] == pytest.approx(np.sqrt(250)) and m["R2"] == pytest.approx(0.9)
    assert m["Bias"] == pytest.approx(-10 / 3)


def test_forecast_uses_the_same_method_as_the_backtest(processed):
    """The accuracy we report must belong to the predictions we publish."""
    df, key, weather = cm._yield_weather("corn")
    year = df["year"].max()
    new = forecast.predict(df[df["year"] < year], df[df["year"] == year], key, weather, LinearRegression())
    tested = cm.backtest("corn", year, make_model=LinearRegression)["predictions"]
    both = new.merge(tested, left_on="fips", right_on="location")
    assert len(both) == len(new) > 0
    assert both["yield"].to_numpy() == pytest.approx(both["weather"].to_numpy())


def test_range_uses_earlier_years_only():
    p = pd.DataFrame({"year": [2000] * 100 + [2001] * 100, "weather": 100.0,
                      "actual": np.r_[np.linspace(90, 110, 100), np.full(100, 300.0)]})
    assert forecast.range_coverage(p, (2001, 2001)) == 0  # 2001 is far outside what 2000 suggests
