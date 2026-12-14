"""Bounded graph snapshots from actual synthetic graph state; no model training."""
import unittest
from unittest.mock import patch
from test_fraud_snapshot_routes import service


class NeighborhoodTests(unittest.TestCase):
    def setUp(self):
        self.store = service.GraphStore()
        self.store.graph.add_edge('SENDER', 'RECEIVER', count=3)
        for i in range(40):
            self.store.graph.add_edge('SENDER', f'N{i:02}', count=i+1)
            self.store.graph.add_edge(f'N{i:02}', 'RECEIVER', count=2)
        self.patch = patch.object(service, 'store', self.store)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def test_bounded_actual_nodes_and_edges_keep_the_scored_pair(self):
        result = service._neighborhood_snapshot('SENDER', 'RECEIVER')
        ids = {n['id'] for n in result['nodes']}
        self.assertLessEqual(len(ids), 18)
        self.assertLessEqual(len(result['edges']), 36)
        self.assertTrue({'SENDER', 'RECEIVER'} <= ids)
        self.assertTrue(result['truncated'])
        self.assertTrue(any(e['source']=='SENDER' and e['target']=='RECEIVER' for e in result['edges']))
        for edge in result['edges']:
            self.assertTrue(self.store.graph.has_edge(edge['source'], edge['target']))
            self.assertEqual(edge['count'], self.store.graph[edge['source']][edge['target']]['count'])
        self.assertEqual(result, service._neighborhood_snapshot('SENDER', 'RECEIVER'))

    def test_self_transfer_is_one_focus_and_no_fabricated_edge(self):
        self.store.graph.clear()
        self.store.graph.add_edge('SAME', 'SAME', count=2)
        result = service._neighborhood_snapshot('SAME', 'SAME')
        self.assertEqual(result['nodes'][0]['role'], 'both')
        self.assertEqual(len(result['nodes']), 1)
        self.assertEqual(result['edges'], [{'source':'SAME','target':'SAME','count':2,'submitted_pair':True}])

    def test_snapshot_isolated_after_payment(self):
        stocked=service.store
        clean=service.GraphStore()
        with patch.object(service,'store',clean):
            before=clean.summary()
            req=service.ScoreRequest(sender_id='FIRST',receiver_id='SECOND',amount=10)
            a=service._score(req)
            b=service._score(req)
            for key in ['risk_score','features','neighborhood','graph','repeat']:
                self.assertEqual(a[key],b[key])
            self.assertEqual(a["neighborhood"]["snapshot"],"isolated_after_payment")
            self.assertEqual(a["features"]["is_new_pair"],1)
            self.assertEqual(a["repeat"]["features"]["is_new_pair"],0)
            self.assertEqual(a["graph"]["events_total"],1)
            self.assertEqual(clean.summary(),before)
            self.assertNotIn('FIRST',clean.graph)
        self.assertIs(service.store,stocked)
