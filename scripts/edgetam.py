#!/usr/bin/env python3
"""Turns EdgeTAM into the two Core ML models in engine/models/edgetam, for Object Mask.

    python scripts/edgetam.py <EdgeTAM checkout> [<a picture> x y]

EdgeTAM is by Meta, Apache-2.0: https://github.com/facebookresearch/EdgeTAM at 7711e012a30a2402c4eaab637bdb00a521302c91,
whose checkpoints/edgetam.pt has the SHA-256 below. Needs Python 3.12 with torch 2.7.1, torchvision 0.22.1,
coremltools 9.0, timm 1.0, hydra-core, omegaconf, iopath and pillow. Nothing else is downloaded.

Two things differ from the exporter in that repository. The picture is normalised the way the model was trained,
which that one leaves out, and clicks and the mask of an earlier answer go into one model with the decoder."""
import hashlib, os, shutil, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, torch, coremltools as ct
from PIL import Image

CHECKPOINT = 'ed2d4850b8792c239689b043c47046ec239b6e808a3d9b6ae676c803fd8780df'
SIZE, CLICKS = 1024, 16
source = os.path.abspath(sys.argv[1]); sys.path.insert(0, source)
to = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'engine', 'models', 'edgetam')
weights = os.path.join(source, 'checkpoints', 'edgetam.pt')
assert hashlib.sha256(open(weights, 'rb').read()).hexdigest() == CHECKPOINT, 'Another checkpoint than the one that was tested.'

import timm.models
made = timm.models.create_model
# The checkpoint has every weight, so the backbone must not fetch its own.
timm.models.create_model = lambda *a, **k: made(*a, **{**k, 'pretrained': False})
from hydra import compose, initialize_config_dir
from hydra.utils import instantiate
from omegaconf import OmegaConf
with initialize_config_dir(config_dir=os.path.join(source, 'sam2', 'configs'), version_base=None):
    config = compose(config_name='edgetam'); OmegaConf.resolve(config)
sam = instantiate(config.model, _recursive_=True)
sam.load_state_dict(torch.load(weights, map_location='cpu', weights_only=True)['model'], strict=True)
sam.eval()

class See(torch.nn.Module):
    """A picture, 0 to 255, to what the model sees in it."""
    def __init__(self):
        super().__init__(); self.sam = sam
        self.register_buffer('mean', torch.tensor([.485, .456, .406]).view(1, 3, 1, 1) * 255)
        self.register_buffer('std', torch.tensor([.229, .224, .225]).view(1, 3, 1, 1) * 255)
    def forward(self, picture):
        seen = self.sam.forward_image((picture - self.mean) / self.std)['backbone_fpn']
        # There is no memory of earlier frames.
        return seen[2] + self.sam.no_mem_embed.view(1, -1, 1, 1), seen[0], seen[1]
class Mark(torch.nn.Module):
    """Clicks on what was seen, and an earlier answer, to four masks and how good each is. Labels: 1 belongs to the
    object, 0 does not, 2 and 3 are the corners of a box."""
    def __init__(self):
        super().__init__(); self.prompt, self.decoder = sam.sam_prompt_encoder, sam.sam_mask_decoder
        self.register_buffer('where', self.prompt.get_dense_pe())
        self.register_buffer('kinds', torch.cat([self.prompt.not_a_point_embed.weight] + [e.weight for e in self.prompt.point_embeddings]))
        self.register_buffer('none', self.prompt.no_mask_embed.weight.view(1, -1, 1, 1))
    def forward(self, seen, fine, finer, points, labels, earlier, has_earlier):
        labels = torch.cat([labels, -torch.ones(1, 1)], 1); points = torch.cat([points, torch.zeros(1, 1, 2)], 1)
        spot = self.prompt.pe_layer.forward_with_coords(points + .5, self.prompt.input_image_size)
        kinds = torch.stack([(labels == k).float() for k in range(-1, 4)], -1)
        clicks = spot * (labels != -1).float().unsqueeze(-1) + kinds @ self.kinds
        dense = self.prompt.mask_downscaling(earlier) * has_earlier + self.none * (1 - has_earlier)
        masks, good, _, there = self.decoder.predict_masks(image_embeddings=seen, image_pe=self.where, sparse_prompt_embeddings=clicks,
            dense_prompt_embeddings=dense, repeat_image=False, high_res_features=[finer, fine])
        return masks, good, there
see, mark = See().eval(), Mark().eval()
with torch.no_grad():
    picture = torch.rand(1, 3, SIZE, SIZE) * 255
    seen, finer, fine = see(picture)
    clicks = (seen, fine, finer, torch.rand(1, 3, 2) * SIZE, torch.tensor([[1., 0., 1.]]), torch.randn(1, 1, 256, 256), torch.ones(1))
    see_traced, mark_traced = torch.jit.trace(see, picture), torch.jit.trace(mark, clicks)
new = dict(minimum_deployment_target=ct.target.macOS13, convert_to='mlprogram', compute_precision=ct.precision.FLOAT16)
n = ct.RangeDim(1, CLICKS, default=1)
made_see = ct.convert(see_traced, inputs=[ct.ImageType('picture', shape=(1, 3, SIZE, SIZE), color_layout=ct.colorlayout.RGB)],
    outputs=[ct.TensorType(k, dtype=np.float16) for k in ('seen', 'finer', 'fine')], **new)
made_mark = ct.convert(mark_traced, inputs=[ct.TensorType('seen', seen.shape, dtype=np.float16), ct.TensorType('fine', fine.shape, dtype=np.float16),
    ct.TensorType('finer', finer.shape, dtype=np.float16), ct.TensorType('points', (1, n, 2)), ct.TensorType('labels', (1, n)),
    ct.TensorType('earlier', (1, 1, 256, 256)), ct.TensorType('has_earlier', (1,))],
    outputs=[ct.TensorType('masks', dtype=np.float32), ct.TensorType('good', dtype=np.float32), ct.TensorType('there', dtype=np.float32)], **new)
for name, model in (('see', made_see), ('mark', made_mark)):
    model.author, model.license = 'Meta (EdgeTAM), converted for Cutline', 'Apache-2.0'
    path = os.path.join(to, name + '.mlpackage'); shutil.rmtree(path, ignore_errors=True); os.makedirs(to, exist_ok=True); model.save(path)
    size = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(path) for f in fs); print(name, round(size / 1e6, 1), 'MB')
shutil.copy(os.path.join(source, 'LICENSE'), os.path.join(to, 'LICENSE'))
