"""Counterfactual checks for the live estimator, separate from frozen replay."""

from pathlib import Path
import pickle
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mtascan import scoring
from mtascan.features import FeatureEngine
from mtascan.config import Settings
from mtascan.store import Store
from mtascan.collector import Collector, Arrival

NOW = 1_900_000_000


def observation(engine, value, tick=NOW, learn=False):
    return engine.compute(
        route_id="A",
        stop_id="S01N",
        observed_ts=tick,
        headway_sec=value,
        event_ts=tick + int(value),
        learn=learn,
    )


def history():
    engine = FeatureEngine()
    for i, x in enumerate([210, 180, 270, 235, 190, 200, 240]):
        observation(engine, x, NOW - 300 + i, True)
    return engine


class PastOnly(unittest.TestCase):
    def test_counterfactual_gap_never_changes_predictors_or_baseline(self):
        for engine in [FeatureEngine(), history()]:
            bundle = scoring.new_bundle()
            a, b = [
                scoring.score_feature_row(bundle, observation(engine, y), learn=False) for y in (90, 1350)
            ]
            self.assertEqual(a["predicted_headway_sec"], b["predicted_headway_sec"])
            self.assertEqual(a["feature_vector"], b["feature_vector"])
            self.assertAlmostEqual(b["residual"] - a["residual"], 1260)
            self.assertTrue(
                set(a["feature_vector"]).isdisjoint(
                    {
                        "headway_sec",
                        "headway_delta_lag",
                        "headway_delta_mean",
                        "lag_ratio",
                        "station_baseline_deviation",
                        "quantile_band_deviation",
                        "rolling_zscore",
                        "event_lead_sec",
                        "feed_delay_sec",
                        "weather_severity",
                        "service_alert_active",
                    }
                )
            )

    def test_no_mutation_during_read_only_scoring(self):
        engine = history()
        b = scoring.new_bundle()
        state = pickle.dumps(b)
        scoring.score_feature_row(b, observation(engine, 800), learn=False)
        self.assertEqual(state, pickle.dumps(b))

    def test_cold_rows_never_calibrate_or_saturate(self):
        engine, b = FeatureEngine(), scoring.new_bundle()
        for i, x in enumerate([120, 1800, 60]):
            row = observation(engine, x, NOW + i, True)
            result = scoring.score_feature_row(b, row)
            self.assertEqual(result["score_details"]["status"], "cold")
            self.assertEqual(result["score_details"]["history_count"], i)
            self.assertEqual(result["score_details"]["components"], [])
            self.assertEqual(result["anomaly_score"], 0)
        self.assertFalse(b.residual_buffer)
        self.assertEqual(b.telemetry.rows_seen, 0)

    def test_context_normalized_before_learning_and_explanations_add_up(self):
        engine, b = history(), scoring.new_bundle()
        b.hst = Mock()
        b.hst.score_one.return_value = 0.5
        b.residual_buffer = [30.0] * 250
        b.telemetry.rows_seen = 250
        result = scoring.score_feature_row(b, observation(engine, 3500))
        self.assertTrue(b.hst.score_one.called)
        feature = b.hst.score_one.call_args.args[0]
        self.assertEqual(feature, b.hst.learn_one.call_args.args[0])
        self.assertTrue(all(0 <= v <= 1 for v in feature.values()))
        self.assertGreater(result["predicted_headway_sec"], 0)
        self.assertAlmostEqual(result["residual"], 3500 - result["predicted_headway_sec"])
        terms = result["score_details"]["components"]
        self.assertEqual(
            {c["key"] for c in terms}, {"local_gap", "relative_gap", "isolation", "residual_tail"}
        )
        self.assertAlmostEqual(sum(c["weight"] for c in terms), 1)
        for c in terms:
            self.assertAlmostEqual(c["value"] * c["weight"], c["contribution"], places=5)
        self.assertAlmostEqual(sum(c["contribution"] for c in terms), result["anomaly_score"], places=5)
        self.assertEqual(
            [c["label"] for c in sorted(terms, key=lambda t: -t["contribution"])[:3]],
            [c["label"] for c in result["reasons"]],
        )

    def test_checkpoint_and_legacy_rows_are_distinct(self):
        with tempfile.TemporaryDirectory() as tmp:
            settings = Settings(state_dir=Path(tmp))
            b = scoring.new_bundle()
            scoring.save_bundle(settings.model_path, b)
            self.assertIsNotNone(scoring.load_bundle(settings.model_path))
            b.__dict__.pop("score_version", None)
            settings.model_path.write_bytes(pickle.dumps(b))
            self.assertIsNone(scoring.load_bundle(settings.model_path))
            db = Store(settings.db_path)
            try:
                legacy = dict(
                    observed_ts=NOW - 30,
                    route_id="A",
                    stop_id="S01N",
                    headway_sec=240,
                    anomaly_score=1.0,
                    reasons=["legacy"],
                )
                db.insert_observations([legacy])
                self.assertEqual(db.recent(since_epoch=NOW - 60)[0]["score_version"], "legacy-v2")
                self.assertIsNone(db.recent(since_epoch=NOW - 60)[0]["score_details"])
                res = scoring.score_feature_row(scoring.new_bundle(), observation(history(), 240))
                db.insert_observations([{**legacy, **res, "observed_ts": NOW, "reasons": []}])
                self.assertEqual(db.count(), 2)
                self.assertEqual(len(db.baseline_history(since_epoch=NOW - 60, before_epoch=NOW)), 2)
                self.assertEqual(db.live_since(NOW - 60), NOW)
                for fn in (db.recent, db.peak_per_stop):
                    stored = fn(since_epoch=db.live_since(NOW - 60))
                    self.assertEqual([r["score_version"] for r in stored], ["past-only-v3"])
                    self.assertEqual(stored[0]["score_details"], res["score_details"])
            finally:
                db.close()

    def test_group_scores_before_any_target_changes_the_learner(self):
        import copy

        b = scoring.new_bundle()
        rows = [observation(history(), 200 + i % 7) for i in range(300)]
        scoring.score_snapshot(b, rows, NOW - 1)
        left, right = copy.deepcopy(b), copy.deepcopy(b)
        test = observation(history(), 241)
        a = scoring.score_snapshot(left, [observation(history(), 90), test], NOW)
        c = scoring.score_snapshot(right, [observation(history(), 1950), test], NOW)
        self.assertEqual(a[1]["predicted_headway_sec"], c[1]["predicted_headway_sec"])
        self.assertEqual(a[1]["anomaly_score"], c[1]["anomaly_score"])
        self.assertEqual(a[1]["score_details"]["status"], "ready")
        first = test["rolling_mean_6"]
        self.assertTrue(0.825 * first <= a[1]["predicted_headway_sec"] <= 1.175 * first)
        before = pickle.dumps(left)
        late = scoring.score_snapshot(left, [test], NOW)[0]
        self.assertEqual(late["score_details"]["baseline"], "rolling_mean")
        self.assertEqual(pickle.dumps(left), before)

    def test_cold_restart_preserves_the_old_database_and_exposes_new_scores(self):
        import sqlite3
        import service
        from fastapi import Response

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(state_dir=Path(tmp))
            with sqlite3.connect(cfg.db_path) as original:
                original.execute("PRAGMA auto_vacuum=INCREMENTAL")
                original.execute("""CREATE TABLE observations(
                    id INTEGER PRIMARY KEY, observed_ts INTEGER NOT NULL, event_ts INTEGER,
                    route_id TEXT NOT NULL, stop_id TEXT NOT NULL, headway_sec REAL NOT NULL,
                    predicted_headway_sec REAL, residual REAL, anomaly_score REAL NOT NULL DEFAULT 0,
                    reasons TEXT)""")
                for i in range(4):
                    original.execute(
                        "INSERT INTO observations VALUES (NULL,?,NULL,'A','S01N',200,200,0,1.0,'[]')",
                        (NOW - 45 + i,),
                    )
            original.close()
            store = Store(cfg.db_path)
            with patch("mtascan.collector.time.time", return_value=NOW):
                collector = Collector(settings=cfg, store=store, bundle=scoring.new_bundle())
            arrivals = [
                Arrival("A", stop, (trip, "fixture", ""), 0, NOW + offset)
                for stop in ("S01N", "S02N")
                for trip, offset in (("a", 600), ("b", 910))
            ]
            rows = collector._extract_and_score(arrivals, NOW)
            self.assertEqual(store.insert_observations(rows), 2)
            self.assertEqual(store.count(), 6)
            self.assertEqual(store.live_since(NOW - 3600), NOW)
            stations = {code: dict(stop_name=code, lat=40.0, lon=-74.0) for code in ["S01N", "S02N"]}
            with (
                patch.object(service, "_collector", collector),
                patch.object(service, "_store", store),
                patch.object(service, "load_stops", return_value=(stations, None)),
                patch.object(service, "_now", return_value=NOW),
                patch.object(service, "load_routes", return_value={}),
            ):
                result = service.state(Response(), window="1h", route_id="All", top=10)
                heat = service.heatmap(Response(), window="1h", route_id="All", limit=10)
                ranked = service.anomalies(
                    Response(), window="1h", route_id="All", min_score=0, order="score", limit=10
                )
            self.assertEqual(result["counters"]["scored_rows"], 1)
            self.assertEqual(result["counters"]["cold_rows"], 1)
            self.assertEqual(sum(result["score_histogram"]), 1)
            self.assertEqual(result["model"]["score_version"], "past-only-v3")
            self.assertEqual(result["model"]["maturity"], "learning")
            for group in (
                result["anomalies"],
                [f["properties"] for f in result["map"]["features"]],
                [f["properties"] for f in heat["features"]],
                ranked["items"],
            ):
                self.assertEqual(len(group), 2)
                for row in group:
                    self.assertEqual(row["score_version"], "past-only-v3")
                    self.assertEqual(
                        row["observed_utc"] if "observed_utc" in row else row["observed_ts_utc"],
                        service._iso(NOW),
                    )
                    expected = "cold" if row["stop_id"] == "S02N" else "warming"
                    self.assertEqual(row["score_details"]["status"], expected)
                    self.assertAlmostEqual(
                        row["anomaly_score"],
                        sum(t["contribution"] for t in row["score_details"]["components"]),
                        4,
                    )
            self.assertEqual(store.recent(since_epoch=NOW - 60)[0]["score_version"], "legacy-v2")
            store.close()
            reopened = Store(cfg.db_path)
            try:
                self.assertEqual(reopened.live_since(NOW - 600), NOW)
                self.assertEqual(reopened.count(), 6)
            finally:
                reopened.close()

    def test_drift_resets_detector_and_old_error_reference(self):
        bundle = scoring.new_bundle()
        bundle.residual_buffer = [120.0] * 300
        bundle.adwin = Mock(drift_detected=True)
        original = bundle.hst
        result = scoring.score_feature_row(bundle, observation(history(), 1245))
        self.assertTrue(result["drifted"])
        self.assertIsNot(original, bundle.hst)
        self.assertEqual(bundle.residual_buffer, [abs(result["residual"])])
        self.assertEqual(bundle.telemetry.residual_q99, 0)
        next_row = scoring.score_feature_row(bundle, observation(history(), 120), learn=False)
        self.assertEqual(next_row["score_details"]["status"], "warming")

    def test_drift_input_is_a_bounded_relative_error(self):
        engine = history()
        for value in (60.0, 200.0, 3500.0):
            b = scoring.new_bundle()
            b.adwin = Mock(drift_detected=False)
            result = scoring.score_feature_row(b, observation(engine, value))
            expected = min(1.0, abs(result["residual"]) / max(120.0, result["predicted_headway_sec"]))
            b.adwin.update.assert_called_once_with(expected)
            self.assertGreaterEqual(expected, 0.0)
            self.assertLessEqual(expected, 1.0)

    def test_prequential_gate_requires_250_past_pairs_and_strictly_lower_error(self):
        b = scoring.new_bundle()
        b.reg = Mock()
        b.reg.predict_one.return_value = 300.0
        b.residual_buffer = [15.0] * 500
        b.shadow_errors.extend([(10.0, 2.0)] * 249)
        sample = observation(history(), 500.0)
        pair = scoring.score_snapshot(b, [sample, sample], NOW)
        self.assertEqual([p["score_details"]["baseline"] for p in pair], ["rolling_mean"] * 2)
        self.assertEqual(len(b.shadow_errors), 250)
        is_active = scoring.score_feature_row(b, sample, learn=False)
        self.assertEqual(is_active["score_details"]["baseline"], "bounded_pa_blend")
        b.shadow_errors.clear()
        b.shadow_errors.extend([(2.0, 2.0)] * 250)
        self.assertEqual(
            scoring.score_feature_row(b, sample, learn=False)["score_details"]["baseline"], "rolling_mean"
        )
        b.shadow_errors.append((1.0, 5.0))
        self.assertEqual(
            scoring.score_feature_row(b, sample, learn=False)["score_details"]["baseline"], "rolling_mean"
        )

    def test_previous_preview_checkpoint_never_seeds_the_new_gate(self):
        b = scoring.new_bundle()
        b.__dict__.pop("score_revision", None)
        with tempfile.TemporaryDirectory() as tmp:
            path = Settings(state_dir=Path(tmp)).model_path
            path.write_bytes(pickle.dumps(b))
            self.assertIsNone(scoring.load_bundle(path))

    def test_cutover_preserves_preview_history_but_not_preview_rankings(self):
        import json

        with tempfile.TemporaryDirectory() as tmp:
            db = Store(Settings(state_dir=Path(tmp)).db_path)
            try:
                row = dict(
                    observed_ts=NOW - 30, route_id="A", stop_id="S01N", headway_sec=250.0, anomaly_score=1.0
                )
                db.insert_observations([row])
                with db._write() as writer:
                    details = [
                        "past-only-v3",
                        4,
                        "warming",
                        "rolling_mean",
                        {"relative_gap": 1.0, "local_gap": 1.0},
                    ]
                    writer.execute("UPDATE observations SET score_details=?", (json.dumps(details),))
                db.set_meta("first_score_past-only-v3", NOW - 30)
                self.assertEqual(db.live_since(NOW - 120), NOW - 30)
                res = scoring.score_feature_row(scoring.new_bundle(), observation(history(), 250.0))
                db.insert_observations([{**row, **res, "observed_ts": NOW, "reasons": []}])
                self.assertEqual(db.live_since(NOW - 120), NOW)
                rows = db.recent(since_epoch=NOW - 120, order="time")
                self.assertEqual(
                    [r["score_details"]["revision"] for r in rows], ["past-only-v3.1", "past-only-v3"]
                )
                self.assertEqual(len(db.baseline_history(since_epoch=NOW - 120, before_epoch=NOW)), 2)
            finally:
                db.close()
