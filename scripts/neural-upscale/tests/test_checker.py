import json
from pathlib import Path

import numpy as np
import pytest
import torch

from nupscale.checker import load_t16, manifest, phase_mask, evaluate, HALO
from nupscale.export import export_model
from nupscale.reconstruct import predict, reconstruct

TEACHER = Path(__file__).resolve().parents[3] / "public/assets/lab/upscale/t16-rgb-v32.json"


def test_phase_encodes_true_misses_and_survives_odd_crops():
    masks = [phase_mask(9, 11, i) for i in range(4)]
    np.testing.assert_array_equal(sum(masks), np.ones((9, 11, 1)))
    x = torch.ones(1, 5, 9, 11)
    net = load_t16(TEACHER, True)
    for i, (y, x0) in enumerate([(0, 0), (0, 1), (1, 1), (1, 0)]):
        x[:, 4] = torch.from_numpy(masks[i][..., 0])
        features = net.assemble(x[:, :, 1:, 3:], 0.1, 200)
        assert features[:, :4].count_nonzero() == 0
        assert features[0, 4, 1-y, 1-x0] == 1
        assert features[:, 4].sum() == 16
    with pytest.raises(ValueError, match="mask"):
        net.assemble(x[:, :4], 0.1, 200)


def test_warm_start_and_gradient(tmp_path):
    net = load_t16(TEACHER, True)
    base = load_t16(TEACHER, False)
    x = torch.rand(1, 5, 16, 16)
    x[:, 4] = torch.from_numpy(phase_mask(16, 16, 3)[..., 0])
    x[:, 3, ::3, ::3] = 1
    with torch.no_grad():
        target = predict(base, x[:, :4], 0.1, 200)
        torch.testing.assert_close(net(x, 0.1, 200), base(x[:, :4], 0.1, 200))
        source = reconstruct(x[:, :4], torch.zeros(1, 16, 16, 16))
        r = 2 * HALO
        fields = torch.cat([source.src_rgb, source.margin, source.src_exists,
                            target.rgb + 0.01, target.covered], 1)[:, :, r:-r, r:-r]
    loss, _ = evaluate(net, x, fields)
    loss.backward()
    assert net.convs[0].weight.grad[:, 4].abs().sum() > 0
    doc = export_model(net, tmp_path, run="test", step=0, dataset="test", manifest_hash="", metrics=None)
    assert doc["inputs"] == "rgbp" and doc["layers"][0]["inC"] == 5


def test_rejects_leakage(tmp_path):
    rows = [dict(key="a", seed=1, split="train", phase=0), dict(key="b", seed=2, split="val", phase=1)]
    for seed in (1, 12345):
        rows[1]["seed"] = seed
        (tmp_path / "pairs.json").write_text(json.dumps(rows))
        with pytest.raises(ValueError, match="overlapping"):
            manifest(tmp_path)
