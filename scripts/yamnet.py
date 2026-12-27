#!/usr/bin/env python3
"""Packs YAMNet into src-tauri/src/modules/live/yamnet, for the sounds of a live recording.
Needs h5py and numpy: python3 scripts/yamnet.py yamnet.h5 yamnet_class_map.csv
From https://storage.googleapis.com/audioset/yamnet.h5 and the TensorFlow models repository
(research/audioset/yamnet), both Apache-2.0. Batch normalisation is folded into the weights, and
the large matrices are kept in eight bits with one scale for every output."""
import csv, os, struct, sys
import h5py, numpy as np

store = h5py.File(sys.argv[1], 'r')
out = bytearray(b'YAM1')
def get(layer, part): return np.array(store[f'{layer}/{layer}/{part}:0'], dtype=np.float64)
def floats(a): out.extend(np.asarray(a, dtype='<f4').tobytes())
def norm(layer):
    scale = 1 / np.sqrt(get(layer + '/bn', 'moving_variance') + 1e-4)
    return scale, get(layer + '/bn', 'beta') - get(layer + '/bn', 'moving_mean') * scale
def matrix(w, bias):  # inputs by outputs
    scale = np.maximum(np.abs(w).max(axis=0), 1e-12) / 127
    floats(scale); floats(bias)
    out.extend(np.round(w / scale).astype(np.int8).tobytes())
scale, bias = norm('layer1/conv')
floats(get('layer1/conv', 'kernel')[:, :, 0, :] * scale); floats(bias)
for n in range(2, 15):
    scale, bias = norm(f'layer{n}/depthwise_conv')
    floats(get(f'layer{n}/depthwise_conv', 'depthwise_kernel')[:, :, :, 0] * scale); floats(bias)
    scale, bias = norm(f'layer{n}/pointwise_conv')
    matrix(get(f'layer{n}/pointwise_conv', 'kernel')[0, 0] * scale, bias)
matrix(get('logits', 'kernel'), get('logits', 'bias'))
to = os.path.join(os.path.dirname(__file__), '..', 'src-tauri', 'src', 'modules', 'live', 'yamnet')
open(os.path.join(to, 'weights.bin'), 'wb').write(out)
names = [r['display_name'] for r in csv.DictReader(open(sys.argv[2]))]
open(os.path.join(to, 'names.txt'), 'w').write('\n'.join(names) + '\n')
print(len(out), 'bytes,', len(names), 'sounds')
