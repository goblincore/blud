"""Export the pilot's learned weights in PyTorch row order. No model runtime in the game."""
import json
import sys
from pathlib import Path

import torch

state = torch.load(Path(sys.argv[1]), weights_only=True, map_location='cpu')
layers = []
for index, inputs, outputs in [(0, 10, 24), (2, 24, 16), (4, 16, 1)]:
    weights = state[f'{index}.weight']
    bias = state[f'{index}.bias']
    if weights.shape != (outputs, inputs) or bias.shape != (outputs,):
        raise ValueError(f'Unexpected layer {index} layout')
    layers.append(dict(weight=weights.tolist(), bias=bias.tolist()))

# Keep the exact float32 values, one layer per line.
print('[\n' + ',\n'.join(json.dumps(layer, allow_nan=False) for layer in layers) + '\n]')
