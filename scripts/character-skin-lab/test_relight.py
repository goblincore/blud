"""Checks for camera convention, alignment and the lighting-only model contract."""
import unittest

import numpy as np
import torch
from torch import nn

from relight import features, geometry, predict


class RelightTest(unittest.TestCase):
    def test_plane_and_depth_step(self):
        mask = np.ones((8, 10), dtype=bool)
        mask[:, 0] = False
        depth = np.full(mask.shape, 2., np.float32)
        depth[:, 5:] = 3.
        p, n = geometry(mask, depth, 1, 1)
        self.assertAlmostEqual(float(p[0, 2]), -2.)
        self.assertGreater(p[0, 1], 0)
        self.assertTrue(np.allclose(n, [0, 0, 1]))

    def test_front_is_identity(self):
        p = np.array([[0., 0., -2.], [.2, .1, -1.5]], np.float32)
        n = np.array([[0., 0., 1.], [0., 0., 1.]], np.float32)
        source = np.array([[1., .3, .1], [.5, .2, 0]], np.float32)
        lamp = dict(position=[0,0,0], axis=[0,0,-1], config=[1,.74,.62,24])
        x = torch.from_numpy(features((p,n), source, lamp))
        self.assertTrue(torch.equal(predict(nn.Linear(10,1), x), torch.from_numpy(source)))

    def test_shadow_keeps_paint_ratios(self):
        x = torch.ones(1, 10)
        x[0, :3] = torch.tensor([1., .3, .05])
        result = predict(lambda _: torch.tensor([[-99.]]), x)
        self.assertTrue(torch.allclose(result / result[0, 0], x[:, :3]))
        self.assertGreater(float(result[0, 0]), .05)


if __name__ == '__main__':
    unittest.main()
