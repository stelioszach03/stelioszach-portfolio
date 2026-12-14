"""Time and isolation checks on synthetic data only."""
import unittest
from datetime import datetime, timedelta, timezone
from test_fraud_snapshot_routes import service
from app.services.feature_engineering import build_edge_features

class ClockTests(unittest.TestCase):
    def test_simulated_time_is_monotone(self):
        stream=service.generate_stream(n=4000, seed=42)
        t=[x.timestamp_utc for x in stream]
        self.assertEqual(sum(b<=a for a,b in zip(t,t[1:])),0)
        self.assertEqual(sum(u>t[-1] for u in t),0)

    def test_window_is_relative_to_event_not_execution_time(self):
        t=datetime(2021,5,1,tzinfo=timezone.utc)
        def payment(n):
            return service.TxEvent(str(n),'a','b',10.,'USD','ach','US','US',t+timedelta(seconds=n))
        store=service.GraphStore()
        for second in [0,300,600]:store.add_event(payment(second))
        _,features=build_edge_features(store,payment(750))
        self.assertAlmostEqual(features['sender_velocity_10m'],2/20)
        self.assertEqual(features['sender_new_account'],1.)

    def test_non_monotone_ingestion_is_rejected(self):
        a,b=service.generate_stream(n=2,seed=22)
        store=service.GraphStore()
        store.add_event(b)
        with self.assertRaises(ValueError):store.add_event(a)
        with self.assertRaises(ValueError):build_edge_features(store,a)
