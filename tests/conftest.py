import shutil
import sys
from pathlib import Path

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import crop_model as cm  # noqa: E402

FIXTURE = Path(__file__).parent / "fixtures" / "corn_yield_weather.csv"


@pytest.fixture
def processed(tmp_path, monkeypatch):
    """A processed-data folder holding only the synthetic corn file; tests may edit their copy."""
    shutil.copy(FIXTURE, tmp_path)
    monkeypatch.setattr(cm, "PROCESSED_DIR", tmp_path)
    return tmp_path


@pytest.fixture
def corn():
    return pd.read_csv(FIXTURE, dtype={"fips": str})
