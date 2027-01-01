#!/usr/bin/env python3
"""Turns EdgeTAM into the four Core ML models in engine/models/edgetam, for masks and for following an object.

    python scripts/edgetam.py <EdgeTAM checkout> [<another folder>]

EdgeTAM is by Meta, Apache-2.0: https://github.com/facebookresearch/EdgeTAM at 7711e012a30a2402c4eaab637bdb00a521302c91,
whose checkpoints/edgetam.pt has the SHA-256 below. Needs Python 3.12 with torch 2.7.1, torchvision 0.22.1,
coremltools 9.0, timm 1.0, hydra-core, omegaconf, iopath and pillow. Nothing else is downloaded.

Three things differ from the exporter in that repository. The picture is normalised the way the model was trained,
which that one leaves out. Clicks and the mask of an earlier answer go into one model with the decoder. And the memory
of earlier frames, which that one does not have, is here: `remember` and `recall`."""
import hashlib, os, shutil, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, torch, coremltools as ct

CHECKPOINT = 'ed2d4850b8792c239689b043c47046ec239b6e808a3d9b6ae676c803fd8780df'
SIZE, CLICKS = 1024, 16
source = os.path.abspath(sys.argv[1]); sys.path.insert(0, source)
to = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'engine', 'models', 'edgetam')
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

# Memories that are looked at: that of the frame it began with, then the last six, and their sixteen pointers.
FRAMES, POINTERS = sam.num_maskmem, sam.max_obj_ptrs_in_encoder
NONE = sam.no_mem_embed.detach().view(1, -1, 1, 1)

class See(torch.nn.Module):
    """A picture, 0 to 255, to what the model sees in it."""
    def __init__(self):
        super().__init__(); self.sam = sam
        self.register_buffer('mean', torch.tensor([.485, .456, .406]).view(1, 3, 1, 1) * 255)
        self.register_buffer('std', torch.tensor([.229, .224, .225]).view(1, 3, 1, 1) * 255)
    def forward(self, picture):
        seen = self.sam.forward_image((picture - self.mean) / self.std)['backbone_fpn']
        # As it is without a memory of earlier frames.
        return seen[2] + NONE, seen[0], seen[1]
class Mark(torch.nn.Module):
    """Clicks on what was seen, and an earlier answer, to four masks and how good each is. Labels: 1 belongs to the
    object, 0 does not, 2 and 3 are the corners of a box, -1 is no click. `plain` is 1 for the frame to begin with, which
    is given with its mask. The pointers say in few numbers what the object is."""
    def __init__(self):
        super().__init__(); self.prompt, self.decoder = sam.sam_prompt_encoder, sam.sam_mask_decoder
        self.pointer = sam.obj_ptr_proj; self.register_buffer('gone', sam.no_obj_ptr.detach().view(1, 1, -1))
        self.register_buffer('where', self.prompt.get_dense_pe())
        self.register_buffer('kinds', torch.cat([self.prompt.not_a_point_embed.weight] + [e.weight for e in self.prompt.point_embeddings]))
        self.register_buffer('none', self.prompt.no_mask_embed.weight.view(1, -1, 1, 1))
    def forward(self, seen, fine, finer, points, labels, earlier, has_earlier, plain):
        labels = torch.cat([labels, -torch.ones(1, 1)], 1); points = torch.cat([points, torch.zeros(1, 1, 2)], 1)
        spot = self.prompt.pe_layer.forward_with_coords(points + .5, self.prompt.input_image_size)
        kinds = torch.stack([(labels == k).float() for k in range(-1, 4)], -1)
        clicks = spot * (labels != -1).float().unsqueeze(-1) + kinds @ self.kinds
        dense = self.prompt.mask_downscaling(earlier) * has_earlier + self.none * (1 - has_earlier)
        masks, good, tokens, there = self.decoder.predict_masks(image_embeddings=seen - NONE * plain, image_pe=self.where, sparse_prompt_embeddings=clicks,
            dense_prompt_embeddings=dense, repeat_image=False, high_res_features=[finer, fine])
        # The frame to begin with has the object, whatever the model thinks.
        is_there = torch.maximum((there > 0).float(), plain.view(1, 1)).unsqueeze(-1)
        return masks, good, there, self.pointer(tokens) * is_there + self.gone * (1 - is_there)

class Remember(torch.nn.Module):
    """What was seen in a frame and the mask of the object in it, above zero, to a memory."""
    def __init__(self): super().__init__(); self.encoder, self.resampler = sam.memory_encoder, sam.spatial_perceiver
    def forward(self, seen, mask):
        mask = torch.nn.functional.interpolate(mask, size=(SIZE, SIZE), mode='bilinear', align_corners=False)
        mask = torch.sigmoid(mask) * sam.sigmoid_scale_for_mem_enc + sam.sigmoid_bias_for_mem_enc
        made = self.encoder(seen - NONE, mask, skip_mask_sigmoid=True)
        return self.resampler(made['vision_features'], made['vision_pos_enc'][0])[0]
def turned(x, turn):
    """Rotary positions without complex numbers, which Core ML does not have."""
    a, b = x[..., 0::2], x[..., 1::2]
    return torch.stack([a * turn[0] - b * turn[1], a * turn[1] + b * turn[0]], -1).flatten(-2)
def attend(q, k, v, mask=None):
    near = (q / k.shape[-1] ** .5) @ k.transpose(-1, -2)
    return torch.softmax(near if mask is None else near + mask, -1) @ v
class Recall(torch.nn.Module):
    """What was seen in a frame and the memories of earlier ones, to what is seen when they are in mind. `has` and
    `has_pointer` are 1 for every place that is filled. The first place is for the frame it began with."""
    def __init__(self):
        super().__init__(); self.memory = sam.memory_attention
        with torch.no_grad():
            self.register_buffer('spot', sam.image_encoder.neck.position_encoding(torch.zeros(1, 256, 64, 64)).flatten(2).transpose(1, 2))
            where = sam.spatial_perceiver(torch.zeros(1, 64, 64, 64), torch.zeros(1, 64, 64, 64))[1]
            # The oldest of the last six comes second, the frame just before this one last.
            when = [sam.maskmem_tpos_enc[FRAMES - 1]] + [sam.maskmem_tpos_enc[FRAMES - 1 - i] for i in range(1, FRAMES)]
            self.register_buffer('places', torch.cat([where + w for w in when], 1))
        cross = self.memory.layers[0].cross_attn_image
        for name, turns in (('here', cross.freqs_cis_q), ('there', cross.freqs_cis_k)):
            self.register_buffer(name, torch.stack([turns.real, turns.imag]))
    def forward(self, seen, memories, pointers, has, has_pointer):
        now = (seen - NONE).flatten(2).transpose(1, 2) + .1 * self.spot
        held = torch.cat([memories.reshape(1, -1, 64), pointers.reshape(1, -1, 64)], 1)
        placed = torch.cat([memories.reshape(1, -1, 64) + self.places, pointers.reshape(1, -1, 64)], 1)
        empty = torch.cat([has.reshape(-1, 1).repeat(1, 512).reshape(-1), has_pointer.reshape(-1, 1).repeat(1, 4).reshape(-1)])
        empty = ((1 - empty) * -1e4).reshape(1, 1, -1)
        for layer in self.memory.layers:
            x, own = layer.norm1(now), layer.self_attn
            q, k = turned(own.q_proj(x), self.here), turned(own.k_proj(x), self.here)
            now = now + own.out_proj(attend(q, k, own.v_proj(x)))
            x, cross = layer.norm2(now), layer.cross_attn_image
            k = cross.k_proj(placed); frames = k[:, :FRAMES * 512].reshape(1, FRAMES, 512, 256)
            # Only the second half of a memory is laid out like a picture.
            frames = torch.cat([frames[:, :, :256], turned(frames[:, :, 256:], self.there)], 2)
            k = torch.cat([frames.reshape(1, -1, 256), k[:, FRAMES * 512:]], 1)
            now = now + cross.out_proj(attend(turned(cross.q_proj(x), self.here), k, cross.v_proj(held), empty))
            now = now + layer.linear2(layer.activation(layer.linear1(layer.norm3(now))))
        return self.memory.norm(now).transpose(1, 2).reshape(1, 256, 64, 64)
see, mark, remember, recall = See().eval(), Mark().eval(), Remember().eval(), Recall().eval()
with torch.no_grad():
    picture = torch.rand(1, 3, SIZE, SIZE) * 255
    seen, finer, fine = see(picture)
    clicks = (seen, fine, finer, torch.rand(1, 3, 2) * SIZE, torch.tensor([[1., 0., 1.]]), torch.randn(1, 1, 256, 256), torch.ones(1), torch.zeros(1))
    held = (seen, torch.randn(1, 1, 256, 256)), (seen, torch.randn(FRAMES, 512, 64), torch.randn(POINTERS, 256), torch.ones(FRAMES), torch.ones(POINTERS))
half = lambda name, like: ct.TensorType(name, like.shape, dtype=np.float16)
n = ct.RangeDim(1, CLICKS, default=1)
parts = {
    'see': (see, picture, [ct.ImageType('picture', shape=(1, 3, SIZE, SIZE), color_layout=ct.colorlayout.RGB)],
        [ct.TensorType(k, dtype=np.float16) for k in ('seen', 'finer', 'fine')]),
    'mark': (mark, clicks, [half('seen', seen), half('fine', fine), half('finer', finer), ct.TensorType('points', (1, n, 2)), ct.TensorType('labels', (1, n)),
        ct.TensorType('earlier', (1, 1, 256, 256)), ct.TensorType('has_earlier', (1,)), ct.TensorType('plain', (1,))],
        [ct.TensorType(k, dtype=np.float32) for k in ('masks', 'good', 'there', 'pointers')]),
    'remember': (remember, held[0], [half('seen', seen), ct.TensorType('mask', (1, 1, 256, 256))], [ct.TensorType('memory', dtype=np.float32)]),
    'recall': (recall, held[1], [half('seen', seen), ct.TensorType('memories', (FRAMES, 512, 64)), ct.TensorType('pointers', (POINTERS, 256)),
        ct.TensorType('has', (FRAMES,)), ct.TensorType('has_pointer', (POINTERS,))], [ct.TensorType('recalled', dtype=np.float16)]),
}
if __name__ == '__main__':
    os.makedirs(to, exist_ok=True)
    for name, (part, given, inputs, outputs) in parts.items():
        with torch.no_grad(): traced = torch.jit.trace(part, given)
        model = ct.convert(traced, inputs=inputs, outputs=outputs, minimum_deployment_target=ct.target.macOS13, convert_to='mlprogram', compute_precision=ct.precision.FLOAT16)
        model.author, model.license = 'Meta (EdgeTAM), converted for Cutline', 'Apache-2.0'
        path = os.path.join(to, name + '.mlpackage'); shutil.rmtree(path, ignore_errors=True); model.save(path)
        size = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(path) for f in fs); print(name, round(size / 1e6, 1), 'MB', flush=True)
    shutil.copy(os.path.join(source, 'LICENSE'), os.path.join(to, 'LICENSE'))
