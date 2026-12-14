import unittest
import numpy as np
import torch
from benchmark import mean_messages, split, summarize, build

class BenchmarkTests(unittest.TestCase):
    def test_period_positions_unknowns(self):
        a,b,c=split(np.array([1,28,29,34,35,49]),np.array([-1,1,1,-1,0,1]))
        self.assertEqual([x.nonzero()[0].tolist() for x in (a,b,c)],[[1],[2],[4,5]])

    def test_neighborhood_mean_and_isolation(self):
        x=torch.tensor([[1.],[3.],[5.]])
        u,v=torch.tensor([0,1]),torch.tensor([2,2])
        self.assertEqual(mean_messages(x,u,v).tolist(),[[0.],[0.],[2.]])
        with self.assertRaises(ValueError):
            build(x,np.array([1,1,2]),u,v,np.array([-1,0,1]))

    def test_per_period_not_global_threshold(self):
        x=summarize(np.array([.8,.7,.3,.1]),np.array([1,1,0,1]),np.array([1,1,2,2]))
        self.assertEqual((x['found'],x['reviewed'],x['positives']),(1,2,3))
        with self.assertRaises(ValueError):
            summarize(np.array([0.,.7]),np.array([0,-1]),np.array([1,2]))
