"""Applies every effect and transition of the built engine to real footage and draws the result.
python3 engine/tests/coverage.py <cutline-engine>   (needs ffmpeg to make the footage)"""
import collections, os, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
root = tempfile.mkdtemp(prefix='cutline-cover-')
clip = os.path.join(root, 'clip.mp4')
subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=12', '-f', 'lavfi', '-i', 'sine=440:d=12', '-c:v', 'libx264',
                '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip], check=True)
e = Engine(sys.argv[1], os.path.join(root, 'data'))
item = e.run('file.import', paths=[clip])['items'][0]
e.run('file.newSequence', name='Edit', width=640, height=360, fps=30, video=2, audio=2)
v1, a1 = e.run('timeline.place', item=item, track='V1', time=0, sourceIn=2 * T, duration=4 * T)['clips']
v2, a2 = e.run('timeline.place', item=item, track='V1', time=4 * T, sourceIn=7 * T, duration=4 * T)['clips']
effects = e.run('effects.list', detail=True)
count, failed, plain = collections.Counter(), [], []
base = e.frame(2.0, 0.5)[5]
cut = e.frame(4.0, 0.5)[5]
def away_from_default(info):
    """A value that should be seen: well inside the range and not the default."""
    kind, start = info['type'], info['default']
    if kind == 'float':
        low, high = info.get('softMin', info.get('min', 0)), info.get('softMax', info.get('max', 100))
        now = start.get('Float', 0) or 0
        return low + (high - low) * (0.7 if now < low + (high - low) * 0.5 else 0.3)
    if kind == 'angle': return 40
    if kind == 'point': return [250, 90]
    if kind == 'color': return '#22cc88'
    if kind == 'choice': return 1 if len(info.get('options', [])) > 1 else None
    if kind == 'bool' and info['id'].endswith('_on'): return None  # switches a whole section off
    if kind == 'bool': return not start.get('Bool', False)
    return None
# On every clip already, or made by commands of their own.
BUILT_IN = {'motion', 'opacity', 'time_remap', 'volume', 'channel_volume', 'panner'}
LAYERS = {'graphic_text': 'graphics.newText', 'graphic_shape': 'graphics.newShape'}
# These change nothing without more than one picture, transparency or illegal colours.
NEED_MORE = {'bevel_alpha', 'alpha_glow', 'track_matte', 'video_limiter', 'auto_align'}
for fx in effects:
    kind = fx['kind']; began = time.time()
    try:
        if fx['id'] in BUILT_IN:
            e.ask('clip', clip=v1 if kind == 'Video' else a1); count[kind] += 1; continue
        if fx['id'] in LAYERS:
            made = e.run(LAYERS[fx['id']], time=2 * T, **({'shape': 'ellipse'} if 'Shape' in LAYERS[fx['id']] else {}))
            if e.frame(2.0, 0.5)[5] == base: plain.append(fx['id'])
            e.run('edit.undo'); count[kind] += 1; continue
        if fx['id'] == 'warp_stabilizer':
            e.run('effects.apply', clips=[v1], effect=fx['id']); e.run('effects.stabilize', clip=v1, wait=True)
            e.frame(2.0, 0.5); e.run('edit.undo'); e.run('edit.undo'); count[kind] += 1; continue
        if kind == 'Video':
            index = e.run('effects.apply', clips=[v1], effect=fx['id'])['applied'][0]['index']
            shown = e.frame(2.0, 0.5)[5]
            for info in fx['paramInfo'][:40]:
                if shown != base: break
                value = away_from_default(info)
                if value is None: continue
                e.run('effects.setParam', clip=v1, effect=index, param=info['id'], value=value)
                shown = e.frame(2.0, 0.5)[5]
            if shown == base: plain.append(fx['id'])
            e.run('effects.remove', clip=v1, index=index)
        elif kind == 'Audio':
            index = e.run('effects.apply', clips=[a1], effect=fx['id'])['applied'][0]['index']
            e.run('clip.audioPeak', clips=[a1])
            e.run('effects.remove', clip=a1, index=index)
        else:
            clips, command = ((v2, 'sequence.applyVideoTransition') if kind == 'VideoTransition' else (a2, 'sequence.applyAudioTransition'))
            e.run(command, clip=clips, effect=fx['id'], edge='in', frames=20)
            if kind == 'VideoTransition' and e.frame(4.0, 0.5)[5] == cut: plain.append(fx['id'])
            s = e.run('sequence.inspect'); tracks = s['video'] + s['audio']
            ids = [t['id'] for track in tracks for t in track['transitions']]
            if not ids: raise RuntimeError('no transition was made')
            e.run('sequence.removeTransition', transitions=ids)
        count[kind] += 1
    except Exception as why:
        failed.append(f"{kind} {fx['id']}: {why}")
        e.run('edit.deselectAll')
    if time.time() - began > 5: print('slow:', fx['id'], round(time.time() - began, 1), 's')
print(dict(count), 'work of', dict(collections.Counter(f['kind'] for f in effects)))
plain = [p for p in plain if p not in NEED_MORE]
if plain: print('no visible change on this footage:', ', '.join(plain))
if failed: print('FAILED:\n' + '\n'.join(failed))
e.close(); shutil.rmtree(root); sys.exit(bool(failed or plain))
