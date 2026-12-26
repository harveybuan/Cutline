"""Calls every command of the built engine on a real edit, with nothing and with likely input, and
checks that the engine answers each one and the edit stays whole.
python3 engine/tests/sweep.py <cutline-engine>   (needs ffmpeg to make the footage)"""
import json, os, re, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
root = tempfile.mkdtemp(prefix='cutline-sweep-')
clip = os.path.join(root, 'clip.mp4')
subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=8', '-f', 'lavfi', '-i', 'sine=440:d=8', '-c:v', 'libx264',
                '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip], check=True)
original = open(clip, 'rb').read()
# Not from a check: what downloads, or writes where it likes.
SKIP = re.compile(r'download|^file\.(open|save|new|export|recover|discard|revert|close|projectManager|openDemo)|^export\.|\.export|^mediaBrowser|^shortcuts|^prefs\.reset|editOriginal|extractAudio|cleanUp|^mediaCache|createProxies|^tts\.|^transcript\.(generate|removeModel)|sequence\.transcribe|saveAs|makeOffline|playAround|shuttle')
def start(n):
    e = Engine(sys.argv[1], os.path.join(root, 'data%d' % n))
    e.run('file.newProject', name='Sweep', force=True)
    item = e.run('file.import', paths=[clip])['items'][0]
    e.run('file.newSequence', name='Edit', width=320, height=180, fps=30, video=3, audio=3)
    for k in range(3): e.run('timeline.place', item=item, track='V1', time=2 * k * T, sourceIn=T, duration=2 * T)
    e.run('graphics.newText', text='Title', time=T); e.run('captions.newTrack', format='Subtitle'); e.run('captions.add', text='Hello', seconds=1)
    e.run('markers.add', time=T, name='One'); e.run('playhead.set', seconds=2.5)
    e.run('file.saveAs', path=os.path.join(root, 'start%d.fcproj' % n))
    return e, item
def likely(params, clip_id, item):
    """The first choice or a usual value for every input the command names."""
    out = {}
    for name, kind in re.findall(r'"(\w+)":\s*("[^"]*"|\[?\w+\]?)', params):
        if name in ('path', 'paths', 'dir', 'destination', 'folder'): continue
        if name == 'clips': out[name] = [clip_id]
        elif name == 'clip': out[name] = clip_id
        elif name in ('item',): out[name] = item
        elif name == 'items': out[name] = [item]
        elif name == 'track': out[name] = 'V1'
        elif name == 'time': out[name] = T
        elif kind.startswith('"') and '|' in kind: out[name] = kind.strip('"').split('|')[0]
        elif kind.startswith('bool'): out[name] = True
        elif kind[0] in 'fiun' and kind[1:3].isdigit() or kind == 'n': out[name] = 1
        elif kind == 'str': out[name] = 'x'
    return out
n = 0; e, item = start(n); begin = os.path.join(root, 'start0.fcproj')
commands = [c for c in e.ask('commands') if not SKIP.search(c['id'])]
ran = refused = 0; bad = []; slow = []
for c in commands:
    for way in ('nothing', 'likely'):
        try:
            e.run('file.open', path=begin, force=True); e.run('edit.selectAll')
            s = e.run('sequence.inspect'); first = s['video'][0]['items'][0]['clip']
            began = time.time()
            try: e.ask('run', timeout=25, command=c['id'], input={} if way == 'nothing' else likely(c['params'], first, item)); ran += 1
            except RuntimeError as why:
                if 'engine stopped' in str(why): raise
                refused += 1
                if 'internal error' in str(why): bad.append(f"{c['id']} ({way}): {why}")
            if time.time() - began > 3: slow.append(f"{c['id']} {time.time() - began:.1f} s")
            e.run('sequence.inspect') if e.ask('state')['duration'] is not None and e.run('project.inspect')['activeSequence'] else None
        except (RuntimeError, TimeoutError, BrokenPipeError) as why:
            bad.append(f"{c['id']} ({way}): {type(why).__name__} {why}")
            e.p.kill(); n += 1; e, item = start(n); begin = os.path.join(root, 'start%d.fcproj' % n)
print(len(commands), 'commands,', ran, 'calls done,', refused, 'refused with a reason')
if slow: print('slow:', ', '.join(slow))
if open(clip, 'rb').read() != original: bad.append('the original file was changed')
if bad: print('BAD:\n' + '\n'.join(bad))
e.close(); shutil.rmtree(root); sys.exit(bool(bad))
