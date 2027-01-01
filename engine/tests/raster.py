"""Checks that a clip made into one film looks as before, plays faster and can come back, with the built engine.
python3 engine/tests/raster.py <cutline-engine> [part]   (needs ffmpeg to make the clips; parts: looks, work)"""
import os, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
W, H, FPS = 1280, 720, 30
root = tempfile.mkdtemp(prefix='cutline-raster-')
def file(name): return os.path.join(root, name)
def sh(*a): subprocess.run(a, check=True, capture_output=True)
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'testsrc2=s={W}x{H}:r={FPS}:d=6', '-f', 'lavfi', '-i', 'sine=440:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', file('moving.mp4'))
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'mandelbrot=s={W}x{H}:r={FPS}', '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-pix_fmt', 'yuv420p', file('back.mp4'))
bad = []
def ok(what, good, detail=''):
    print(('ok   ' if good else 'FAIL ') + what, '' if good else str(detail)[:500], flush=True)
    if not good: bad.append(what)
def refused(what, call, words):
    try: call()
    except RuntimeError as e: ok(what, words in str(e), str(e))
    else: ok(what, False, 'was allowed')
data = file('data'); os.makedirs(data)
e = Engine(sys.argv[1], data)
part = next((a for a in sys.argv[2:] if not a.startswith('-')), '')
def new():
    e.run('file.newProject', name='R', force=True)
    items = e.run('file.import', paths=[file('back.mp4'), file('moving.mp4')])['items']
    e.run('file.newSequence', name='S', width=W, height=H, fps=FPS, video=3, audio=2)
    e.run('file.saveAs', path=file('edit.fcproj')) if not os.path.exists(file('edit.fcproj')) else None
    e.run('timeline.place', item=items[0], track='V1', time=0, sourceIn=0, duration=6 * T)
    return items
def place(item, at=1, source=1, long=2, track='V2'): return e.run('timeline.place', item=item, track=track, time=int(at * T), sourceIn=int(source * T), duration=int(long * T))['clips'][0]
def detail(clip): return e.ask('clip', clip=clip)['clip']
def effect(clip, name):
    e.run('effects.apply', clip=clip, effect=name)
    return [x['effect'] for x in detail(clip)['effects']].index(name)
def put(clip, effect_, **values):
    index = effect_ if isinstance(effect_, int) else [x['effect'] for x in detail(clip)['effects']].index(effect_)
    for k, v in values.items(): e.run('effects.setParam', clip=clip, effect=index, param=k, value=v)
def key(clip, effect_, param, *pairs):
    index = [x['effect'] for x in detail(clip)['effects']].index(effect_)
    for at, v in pairs: e.run('effects.addKeyframe', clip=clip, effect=index, param=param, time=int(at * T), value=v)
def picture(at, scale=1): return e.frame(at + .001, scale)[5]
def exported(at):
    """What an export shows, which the processor draws."""
    path = file('frame.png'); e.run('file.exportFrame', path=path, time=round(at * FPS) * T // FPS)
    made = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], check=True, capture_output=True).stdout
    os.remove(path); return made
def frames(a, b, count=5): return [exported(round((a + (b - a) * i / (count - 1)) * FPS) / FPS) for i in range(count)]
def apart(a, b):
    d = [abs(x - y) for x, y in zip(a, b)]
    return sum(d) / len(d), sum(v > 12 for v in d) / len(d)
def job(id, most=90):
    end = time.time() + most
    while time.time() < end:
        found = [j for j in e.run('jobs.list') if j['id'] == id]
        if found and found[0]['finished']: return found[0]
        time.sleep(.05)
    raise TimeoutError('the film')
def film(clip, **more):
    done = job(e.ask('raster.start', clip=clip, **more)['job'])
    if done['result'].get('error'): raise RuntimeError(done['result']['error'])
    return done
def same(what, clip, a, b, near=.6, **more):
    was = frames(a, b); t = time.time(); done = film(clip, **more); took = time.time() - t; now = frames(a, b)
    far = [apart(x, y) for x, y in zip(was, now)]
    ok(f'{what}: {max(f[0] for f in far):.2f} of 255 apart at most, {max(f[1] for f in far):.2%} of it clearly ({took:.1f} s)', max(f[0] for f in far) < near and max(f[1] for f in far) < .004, far)
    return was, now, done

if part in ('', 'looks'):
    back, moving = new()
    # 1. A title that moves, with a shadow and partly transparent.
    e.run('graphics.newText', text='Night drive', seconds=2, time=T, fontSize=150, color='#ffcc22', shadow=True, stroke=True)
    title = e.ask('state') and e.run('state.inspect')['selection']
    title = title[0] if title else None
    key(title, 'motion', 'position', (0, [400, 300]), (1.9, [800, 420])); put(title, 'motion', rotation=12, scale=130); key(title, 'opacity', 'opacity', (0, 20), (1, 90))
    same('a title that moves and fades in', title, 1, 2.9)
    new_ = detail(title)
    ok('it is one film now, in its place', new_['start'] == T and new_['duration'] == 2 * T and len(new_['effects']) == 3, new_)
    e.run('edit.undo'); ok('one undo takes it back', len(detail(title)['effects']) == 4, detail(title)['effects'])
    # 2. Heavy effects, also where they make more than the clip's own pixels.
    back, moving = new(); clip = place(moving)
    put(clip, effect(clip, 'gaussian_blur'), blurriness=40); put(clip, effect(clip, 'drop_shadow'), distance=40); put(clip, 'motion', scale=55, rotation=-8)
    was = time.time(); [picture(1 + i / FPS) for i in range(20)]; was = time.time() - was
    same('a clip with blur and shadow', clip, 1, 2.9)
    now = time.time(); [picture(2 + i / FPS) for i in range(20)]; now = time.time() - now
    print(f'     a picture took {was * 50:.0f} ms and takes {now * 50:.0f} ms', flush=True)
    # 3. Faster, slower, backwards, and a blend mode.
    for what, more in (('twice as fast', dict(speed=200)), ('backwards', dict(speed=100, reverse=True)), ('slowly backwards', dict(speed=50, reverse=True))):
        back, moving = new(); clip = place(moving, long=1.5); e.run('clip.speedDuration', clip=clip, **more)
        d = detail(clip); a = d['start'] / T; same(what, clip, a, a + d['duration'] / T - 1 / FPS)
    back, moving = new(); clip = place(moving); put(clip, 'opacity', blend='Multiply', opacity=70); put(clip, 'motion', scale=60)
    same('mixed with the clip below', clip, 1, 2.9)
    # 4. A dissolve at its beginning shows more of it than the clip.
    back, moving = new(); clip = place(moving, at=2, source=2); e.run('timeline.place', item=back, track='V2', time=0, sourceIn=2 * T, duration=2 * T)
    put(clip, effect(clip, 'tint'), amount=60)
    e.run('sequence.applyVideoTransition', clip=clip, edge='in', effect='cross_dissolve', frames=30, align='center')
    same('a dissolve at the cut', clip, 1.4, 3.9)
    # 5. Twice the size stays sharp when it is enlarged; half is smaller.
    for size in (2, .5):
        back, moving = new(); e.run('graphics.newText', text='Sharp', seconds=2, time=T, fontSize=120); t = e.run('state.inspect')['selection'][0]
        was = picture(1.5); film(t, size=size); now = picture(1.5); far = apart(was, now)
        ok(f'at {size} times the size it is as large as before ({far[0]:.2f} apart)', far[0] < (.5 if size == 2 else 1.5), far)

if part in ('', 'work'):
    back, moving = new()
    clip = place(moving); put(clip, effect(clip, 'gaussian_blur'), blurriness=30)
    sound = [i for t in e.run('sequence.inspect')['audio'] for i in t['items']]
    was = frames(1, 2.9)
    inside = lambda: [f for d, _, fs in os.walk(root) for f in fs if f.endswith('.mov')]
    before = len(inside())
    film(clip); now = frames(1, 2.9)
    ok('the film lies beside the edit and nothing else does', len(inside()) == before + 1 and not [f for d, _, fs in os.walk(root) for f in fs if 'part' in f], inside())
    ok('the sound stays', [i for t in e.run('sequence.inspect')['audio'] for i in t['items']] == sound and len(sound) == 1, [(x, y) for x, y in zip(sound, [i for t in e.run('sequence.inspect')['audio'] for i in t['items']]) if x != y])
    refused('a film of a film', lambda: e.ask('raster.start', clip=clip), 'one film already')
    # Cut, trim and bring back.
    e.run('timeline.razor', time=2 * T, track='V2')
    parts = [i['clip'] for i in e.run('sequence.inspect')['video'][1]['items']]
    ok('it can be cut in two', len(parts) == 2, parts)
    second = parts[1]; cut = frames(2, 2.9)
    ok('the second part comes back', e.ask('clip.restore', clip=second)['result'] == {'clip': second})
    far = [apart(a, b) for a, b in zip(frames(2, 2.9), cut)]
    ok('and shows the same moment', max(f[0] for f in far) < .6 and len(detail(second)['effects']) == 4, far)
    ok('the first is a film still', len(detail(parts[0])['effects']) == 3)
    names = lambda: str(e.run('project.inspect'))
    there = names(); e.ask('clip.restore', clip=parts[0])
    ok('after the last one nothing is left in the project', len(names()) < len(there), (names(), there))
    far = [apart(a, b) for a, b in zip(frames(1, 2.9), was)]; ok('and all is as it was', max(f[0] for f in far) == 0, far)
    # Changed since.
    back, moving = new(); clip = place(moving); put(clip, effect(clip, 'gaussian_blur'), blurriness=30); film(clip); put(clip, 'motion', scale=50)
    ok('a film that was changed asks first', e.ask('clip.restore', clip=clip)['result'] == {'changed': True} and len(detail(clip)['effects']) == 3)
    ok('and comes back anyway when told to', e.ask('clip.restore', clip=clip, anyway=True)['result'] == {'clip': clip} and len(detail(clip)['effects']) == 4)
    refused('a clip without an editable version', lambda: e.ask('clip.restore', clip=clip), 'no editable version')
    # Meanwhile.
    count = len(inside())
    id = e.ask('raster.start', clip=clip)['job']; e.run('jobs.cancel', job=id); done = job(id)
    ok('it can be stopped, and leaves nothing', 'Stopped' in done['status'] and len(inside()) == count and len(detail(clip)['effects']) == 4, (done, inside()))
    id = e.ask('raster.start', clip=clip)['job']; put(clip, 'gaussian_blur', blurriness=10); done = job(id)
    ok('a clip changed meanwhile is left alone', 'changed meanwhile' in done['status'] and len(inside()) == count and len(detail(clip)['effects']) == 4, done)
    id = e.ask('raster.start', clip=clip)['job']; e.run('timeline.move', moves=[{'clip': clip, 'track': 'V2', 'time': 3 * T}]); done = job(id)
    ok('one that was moved is replaced where it is', detail(clip)['start'] == 3 * T and len(detail(clip)['effects']) == 3, (done, detail(clip)['start']))
    back, moving = new(); clip = place(moving); id = e.ask('raster.start', clip=clip)['job']; new(); done = job(id)
    ok('nothing is written into another project', 'Another project' in done['status'], done)
    # Somebody went on working in the editable version.
    back, moving = new(); clip = place(moving); here = e.run('project.inspect')['activeSequence']; film(clip)
    kept = next(c['item'] for b in e.run('project.inspect')['root']['children'] if b['name'] == 'Editable versions' for c in b['children'])
    e.run('sequence.open', item=kept); e.run('timeline.place', item=back, track='V1', time=5 * T, sourceIn=0, duration=T); e.run('sequence.open', item=here)
    refused('what was added to the editable version is not thrown away', lambda: e.ask('clip.restore', clip=clip), 'more than this clip')
    # Two of the same name at once.
    back, moving = new(); one, two = place(moving, at=0, long=1), place(moving, at=2, source=3, long=1); put(two, effect(two, 'tint'), amount=100)
    was = [exported(.5), exported(2.5)]; ids = [e.ask('raster.start', clip=c)['job'] for c in (one, two)]; [job(i) for i in ids]
    far = [apart(a, b)[0] for a, b in zip(was, [exported(.5), exported(2.5)])]
    ok('two films of clips with one name do not mix', max(far) < .6 and detail(one)['item'] != detail(two)['item'], far)
    # A film that is on the clipboard when its clip comes back.
    e.run('timeline.select', clips=[one]); e.run('edit.copy'); e.ask('clip.restore', clip=one); e.run('timeline.select', clips=[]); e.frame(4); e.run('edit.paste')
    pasted = [i['clip'] for t in e.run('sequence.inspect')['video'] for i in t['items'] if i['clip'] not in (one, two) and i['start'] >= 3.9 * T]
    ok('a copied film can still be pasted and comes back too', len(pasted) == 1 and e.ask('clip.restore', clip=pasted[0])['result'] == {'clip': pasted[0]} and len(detail(pasted[0])['effects']) == 3, pasted)
    # The project as part of another one, where every number is a new one.
    path = file('part.fcproj'); e.run('file.saveAs', path=path); before = exported(2.5)
    new(); [e.run('file.newSequence', name=f'Other {i}', width=W, height=H, fps=FPS, video=1, audio=1) for i in range(5)]
    e.run('file.import', paths=[path]); flat = lambda items: [x for i in items for x in [i, *flat(i.get('children') or [])]]
    others = [i for i in flat(e.run('project.inspect')['root']['children']) if i.get('type') == 'Sequence']; found = None
    for i in others:
        e.run('sequence.open', item=i['item']); films = [c for t in e.run('sequence.inspect')['video'] for c in t['items'] if t['name'] == 'Video 2' and c['start'] == 2 * T]
        if films: found = films[0]['clip']; break
    count = len(others); done = e.ask('clip.restore', clip=found)['result']
    left = [i for i in flat(e.run('project.inspect')['root']['children']) if i.get('type') == 'Sequence']
    ok('in another project the right clip comes back, and no other sequence goes', done == {'clip': found} and [x['effect'] for x in detail(found)['effects']][-1] == 'tint' and count - len(left) == 1 and sum(i['name'].startswith('Other') for i in left) == 5 and apart(exported(2.5), before)[0] < .6, (done, count, [i['name'] for i in left]))
    # What the picture itself says about its place.
    back, moving = new(); clip = place(moving); effect(clip, 'timecode'); id = e.ask('raster.start', clip=clip)['job']; e.run('timeline.move', moves=[{'clip': clip, 'track': 'V2', 'time': 3 * T}]); done = job(id)
    ok('one that shows the time is not replaced after it was moved', 'changed meanwhile' in done['status'] and len(detail(clip)['effects']) == 4, done)
    # Pixels that are not square.
    back, moving = new(); e.run('clip.interpretFootage', items=[back], pixelAspect=[4, 3]); e.run('project.select', items=[back]); e.run('file.newSequenceFromClip'); clip = place(moving, track='V1', at=7); put(clip, 'motion', scale=70, rotation=10)
    was = exported(8); film(clip); far = apart(was, exported(8)); ok(f'in an edit with wide pixels it is as wide as before ({far[0]:.2f} apart)', far[0] < .6 and sum(v > 40 for v in was) > len(was) / 8, (far, e.run('sequence.inspect').get('settings')))
    # Refusals.
    back, moving = new(); clip = place(moving); k = effect(clip, 'track_matte'); put(clip, k, matte='Video 1')
    refused('a matte needs its track', lambda: e.ask('raster.start', clip=clip), 'needs another track')
    refused('an unknown size', lambda: e.ask('raster.start', clip=clip, size=3), 'size must be')
    layer = e.run('file.newAdjustmentLayer')['item']; over = place(layer, at=4, source=0, long=1)
    refused('an adjustment layer', lambda: e.ask('raster.start', clip=over), 'adjustment layer')

print('all fine' if not bad else f'{len(bad)} wrong: {bad}')
e.close()
if '--keep' in sys.argv: print(root)
else: shutil.rmtree(root)
sys.exit(bool(bad))
