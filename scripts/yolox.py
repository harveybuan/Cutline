#!/usr/bin/env python3
"""Turns YOLOX-tiny into the Core ML model in engine/models/yolox, which finds people and things in a picture.

    python scripts/yolox.py <YOLOX checkout> <yolox_tiny.pth> [<another folder>]

YOLOX is by Megvii, Apache-2.0: https://github.com/Megvii-BaseDetection/YOLOX at 6ddff4824372906469a7fae2dc3206c7aa4bbaee.
The weights are from its release 0.1.1rc0 and have the SHA-256 below. Needs the same Python packages as scripts/edgetam.py.

The model takes pictures of 640 by 640 points, as it was trained on sizes up to that, and gives boxes and how sure it is of
each kind of thing. Which boxes mean the same thing is settled in the engine."""
import hashlib, importlib.util, os, shutil, sys, types, warnings
warnings.filterwarnings('ignore')
import numpy as np, torch, coremltools as ct

CHECKPOINT = '9de513de589ac98bb92d3bca53b5af7b9acfa9b0bacb831f7999d0f7afaee8f0'
SIDE = 640
source, weights = (os.path.abspath(p) for p in sys.argv[1:3])
to = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'engine', 'models', 'yolox')
assert hashlib.sha256(open(weights, 'rb').read()).hexdigest() == CHECKPOINT, 'Other weights than those that were tested.'
# Only the files that describe the network. The rest of the package is for training, and needs more than is here.
for name in ('yolox', 'yolox.models'):
    sys.modules[name] = types.ModuleType(name); sys.modules[name].__path__ = []
def part(name):
    spec = importlib.util.spec_from_file_location('yolox.models.' + name, os.path.join(source, 'yolox', 'models', name + '.py'))
    made = sys.modules[spec.name] = importlib.util.module_from_spec(spec); spec.loader.exec_module(made); return made
part('network_blocks'); part('darknet')
Backbone = part('yolo_pafpn').YOLOPAFPN
# What only training uses.
for name in ('yolox.utils', 'loguru'):
    sys.modules[name] = types.ModuleType(name); sys.modules[name].__getattr__ = lambda name: None
part('losses'); Head = part('yolo_head').YOLOXHead

class Subjects(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.backbone = Backbone(0.33, 0.375); self.head = Head(80, 0.375)
        places, steps = [], []
        for step in self.head.strides:
            side = SIDE // step; y, x = torch.meshgrid(torch.arange(side), torch.arange(side), indexing='ij')
            places.append(torch.stack([x, y], -1).reshape(-1, 2)); steps.append(torch.full((side * side, 1), step))
        self.register_buffer('places', torch.cat(places).float()); self.register_buffer('steps', torch.cat(steps).float())
    def forward(self, picture):
        boxes, sure = [], []
        for k, seen in enumerate(self.backbone(picture)):
            h = self.head; x = h.stems[k](seen); what, where = h.cls_convs[k](x), h.reg_convs[k](x)
            boxes.append(h.reg_preds[k](where).flatten(2)); sure.append((h.cls_preds[k](what).sigmoid() * h.obj_preds[k](where).sigmoid()).flatten(2))
        boxes, sure = torch.cat(boxes, 2).transpose(1, 2), torch.cat(sure, 2).transpose(1, 2)
        # The middle of each box and its size, in points of the picture.
        return torch.cat([(boxes[..., :2] + self.places) * self.steps, boxes[..., 2:].exp() * self.steps], -1), sure
model = Subjects(); saved = torch.load(weights, map_location='cpu', weights_only=True)['model']
missing, more = model.load_state_dict(saved, strict=False)
assert not more and set(missing) == {'places', 'steps'}, (missing, more)
model.eval()
if __name__ == '__main__':
    with torch.no_grad(): traced = torch.jit.trace(model, torch.rand(1, 3, SIDE, SIDE) * 255)
    made = ct.convert(traced, inputs=[ct.ImageType('picture', shape=(1, 3, SIDE, SIDE), color_layout=ct.colorlayout.BGR)],
        outputs=[ct.TensorType(name, dtype=np.float32) for name in ('boxes', 'sure')], minimum_deployment_target=ct.target.macOS13,
        convert_to='mlprogram', compute_precision=ct.precision.FLOAT16)
    made.author, made.license = 'Megvii (YOLOX), converted for Cutline', 'Apache-2.0'
    os.makedirs(to, exist_ok=True); path = os.path.join(to, 'subjects.mlpackage'); shutil.rmtree(path, ignore_errors=True); made.save(path)
    shutil.copy(os.path.join(source, 'LICENSE'), os.path.join(to, 'LICENSE'))
    print(round(sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(path) for f in fs) / 1e6, 1), 'MB')
