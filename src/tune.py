"""Find settings for the tree models with Optuna and save them to src/model_settings.json.

Each trial is scored by its MAE on the validation years 2010-2017, every year predicted from earlier years
only. The test years are never loaded into a trial, so forecast.py can still measure the result fairly.
Run: python src/tune.py            (needs requirements-ml.txt; forecast.py reads the saved settings)
See: optuna-dashboard sqlite:///data/optuna.db      (every trial, at http://localhost:8080)
"""
import argparse
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import optuna

import crop_model as cm
from forecast import SETTINGS, TREE_MODELS, VALIDATION

HISTORY = Path(__file__).resolve().parent.parent / "data" / "optuna.db"

SPACES = {
    "Random forest": lambda t: {
        "min_samples_leaf": t.suggest_int("min_samples_leaf", 10, 150, log=True),
        "max_features": t.suggest_float("max_features", 0.2, 0.6),
        "max_samples": t.suggest_float("max_samples", 0.05, 0.3)},
    "Gradient boosting": lambda t: {
        "learning_rate": t.suggest_float("learning_rate", 0.02, 0.2, log=True),
        "max_iter": t.suggest_int("max_iter", 50, 400, log=True),
        "max_leaf_nodes": t.suggest_int("max_leaf_nodes", 4, 40, log=True),
        "min_samples_leaf": t.suggest_int("min_samples_leaf", 20, 1000, log=True),
        "max_features": t.suggest_float("max_features", 0.2, 1.0),
        "l2_regularization": t.suggest_float("l2_regularization", 0.01, 100, log=True)},
}


def small(model):
    """Fewer trees while searching: forests take most of the time, and their ranking barely depends on it."""
    return model.set_params(n_estimators=20) if hasattr(model, "n_estimators") else model


def history():
    """Where trials are recorded. The four searches write to it at once, so each waits for its turn."""
    return optuna.storages.RDBStorage(f"sqlite:///{HISTORY}", engine_kwargs={"connect_args": {"timeout": 60}})


def tune(job):
    crop, name, trials = job
    optuna.logging.set_verbosity(optuna.logging.WARNING)

    def error(trial):
        settings = SPACES[name](trial)
        result = cm.backtest(crop, VALIDATION[0], make_model=lambda: small(TREE_MODELS[name](settings)), last_test_year=VALIDATION[1])
        return result["overall"]["weather_mae"]

    study = optuna.create_study(study_name=f"{crop}, {name}", storage=history(), direction="minimize", sampler=optuna.samplers.TPESampler(seed=0))
    study.enqueue_trial(TREE_MODELS[name].start)  # the hand-picked settings, so tuning cannot do worse on validation
    study.optimize(error, n_trials=trials)
    return crop, name, study.trials[0].value, study.best_value, study.best_params


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--trials", type=int, default=30, help="trials per crop and model")
    parser.add_argument("--try", dest="trying", action="store_true", help="only look: keep the saved settings")
    args = parser.parse_args()
    HISTORY.parent.mkdir(exist_ok=True)
    HISTORY.unlink(missing_ok=True)  # each run starts a new history
    history()  # create the tables once, before the searches start
    jobs = [(crop, name, args.trials) for crop in ("corn", "wheat") for name in SPACES]
    found = {}
    with ProcessPoolExecutor(4) as pool:
        for crop, name, before, after, settings in pool.map(tune, jobs):
            print(f"{crop}, {name}: validation MAE {before:.2f} -> {after:.2f} with {settings}")
            found.setdefault(crop, {})[name] = settings
    if not args.trying:
        SETTINGS.write_text(json.dumps(found, indent=1) + "\n")


if __name__ == "__main__":
    main()
