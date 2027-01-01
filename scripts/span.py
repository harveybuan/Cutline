#!/usr/bin/env python3
"""Turns a SPAN network into the Core ML model in engine/models/span, which makes pictures twice as large.

    python scripts/span.py <2xNomosUni_span_multijpg.safetensors> [<another folder> [<side of a tile>]]

The weights are 2xNomosUni_span_multijpg by Philip Hofmann, CC BY 4.0: https://github.com/Phhofm/models/releases. They have
the SHA-256 below. The network is SPAN by Cheng Wan and others,
Apache-2.0: https://github.com/hongyuanyu/SPAN at c77a5917759f09e66fbc7124220c5afc5ee221e5, span_arch.py, written down
here without what only training needs. Needs the same Python packages as scripts/edgetam.py.

Going through it twice makes a picture four times as large, closer to the true one than the 4x network of the same author
does. The model takes a square tile of red, green and blue from 0 to 1. A point of the answer depends on what is at most REACH
points away from it, so tiles that overlap by that much on each side fit together without a seam."""
import hashlib, json, os, shutil, struct, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, torch, torch.nn.functional as F, coremltools as ct

CHECKPOINT = 'bee2a9c082f2b8f6e7f5db504b36593c24a1a959511f587114c399ca58b9c92c'
SIDE, REACH = 512, 22
WIDE, TIMES = 48, 2

def read(path, digest=CHECKPOINT):
    """The numbers in a safetensors file, which holds nothing else."""
    raw = open(path, 'rb').read(); assert hashlib.sha256(raw).hexdigest() == digest, 'Other weights than those that were tested.'
    size = struct.unpack('<Q', raw[:8])[0]; head = json.loads(raw[8:8 + size]); body = raw[8 + size:]; kinds = {'F16': np.float16, 'F32': np.float32}
    return {name: torch.from_numpy(np.frombuffer(body[slice(*e['data_offsets'])], kinds[e['dtype']]).reshape(e['shape']).astype(np.float32).copy())
        for name, e in head.items() if name != '__metadata__'}

class Large(torch.nn.Module):
    """In training each step is three convolutions and a way around them. Together they are one of 3 by 3."""
    def __init__(self, saved):
        super().__init__()
        def one(name, into, out):
            w1, w2, w3 = (saved[f'{name}.conv.{i}.weight'] for i in range(3)); b1, b2, b3 = (saved[f'{name}.conv.{i}.bias'] for i in range(3))
            w = torch.einsum('oh,hmyx,mi->oiyx', w3[:, :, 0, 0], w2, w1[:, :, 0, 0]); w[:, :, 1, 1] += saved[f'{name}.sk.weight'][:, :, 0, 0]
            b = w3[:, :, 0, 0] @ (w2.sum((2, 3)) @ b1 + b2) + b3 + saved[f'{name}.sk.bias']
            made = torch.nn.Conv2d(into, out, 3, padding=1); made.weight.data, made.bias.data = w, b; return made
        self.first, self.last = one('conv_1', 3, WIDE), one('conv_2', WIDE, WIDE)
        self.blocks = torch.nn.ModuleList(torch.nn.ModuleList(one(f'block_{n}.c{i}_r', WIDE, WIDE) for i in (1, 2, 3)) for n in range(1, 7))
        self.join = torch.nn.Conv2d(4 * WIDE, WIDE, 1); self.up = torch.nn.Conv2d(WIDE, 3 * TIMES * TIMES, 3, padding=1)
        for made, name in ((self.join, 'conv_cat'), (self.up, 'upsampler.0')): made.weight.data, made.bias.data = saved[name + '.weight'], saved[name + '.bias']
        self.register_buffer('mean', torch.tensor([0.4488, 0.4371, 0.4040]).view(1, 3, 1, 1))
    def forward(self, picture):
        x = begun = self.first((picture - self.mean) * 255.)
        seen = []
        for a, b, c in self.blocks:
            inner = F.silu(a(x)); out = c(F.silu(b(inner))); seen.append((x, inner)); x = (out + x) * (out.sigmoid() - .5)
        # What came out of the first block, and the first step of the last one. SPAN's own code changes that step where it
        # is when it applies the SiLU, so what it hands on is what comes after it.
        return F.pixel_shuffle(self.up(self.join(torch.cat([begun, self.last(x), seen[1][0], seen[5][1]], 1))), TIMES)

def model(path):
    return Large(read(path)).eval()
def convert(made, side):
    with torch.no_grad(): traced = torch.jit.trace(made, torch.rand(1, 3, side, side))
    made = ct.convert(traced, inputs=[ct.TensorType('picture', shape=(1, 3, side, side), dtype=np.float16)], outputs=[ct.TensorType('large', dtype=np.float16)],
        minimum_deployment_target=ct.target.macOS13, convert_to='mlprogram', compute_precision=ct.precision.FLOAT16)
    made.author, made.license = 'Philip Hofmann (weights), Cheng Wan and others (SPAN), converted for Cutline', 'CC BY 4.0 (weights), Apache-2.0 (network)'
    return made

if __name__ == '__main__':
    side = int(sys.argv[3]) if len(sys.argv) > 3 else SIDE
    to = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'engine', 'models', 'span')
    os.makedirs(to, exist_ok=True); path = os.path.join(to, 'large.mlpackage'); shutil.rmtree(path, ignore_errors=True)
    convert(model(sys.argv[1]), side).save(path)
    print(path, round(sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(path) for f in fs) / 1e6, 2), 'MB')
