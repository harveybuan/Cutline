"""Clips that are made larger: python3 engine/tests/upscale.py <engine> [<part>]
Everything about the clip stays as it was but the points of its picture, and the original comes back. Needs ffmpeg."""
import base64, io, os, shutil, signal, subprocess, sys, tempfile, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from client import Engine

T, FPS, W, H = 254016000000, 30, 320, 180
root = tempfile.mkdtemp(prefix='cutline-upscale-'); file = lambda *p: os.path.join(root, *p); wrong = []
part = next((a for a in sys.argv[2:] if not a.startswith('-')), '')
def ok(what, good, detail=''):
    print('ok  ' if good else 'FAIL', what, '' if good else str(detail)[:600], flush=True)
    if not good: wrong.append(what)
def refused(what, do, words):
    try: do()
    except RuntimeError as why: ok(what, words in str(why), why)
    else: ok(what, False, 'was allowed')
def ffmpeg(*args): subprocess.run(['ffmpeg', '-v', 'error', '-y', *map(str, args)], check=True)
# Every frame has a number: a white bar at a place of its own, over something with edges and colour.
def counted(path, size=(W, H), seconds=4, more=(), sound=True, kind=('-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p')):
    w, h = size
    ffmpeg('-f', 'lavfi', '-i', f'testsrc2=s={w}x{h}:r={FPS}:d={seconds}', '-f', 'lavfi', '-i', f'sine=330:d={seconds}', *(() if sound else ('-an',)),
        '-vf', f"drawbox=x=0:y=ih-20:w=iw:h=20:color=black:t=fill,drawbox=x='2*n':y=ih-20:w=4:h=20:color=white:t=fill" .replace("'2*n'", '0') + f",geq=lum='if(gte(Y,H-20),if(between(X,2*N,2*N+3),235,16),lum(X,Y))':cb='if(gte(Y,H/2-10),128,cb(X,Y))':cr='if(gte(Y,H/2-10),128,cr(X,Y))'", *more, *kind, *(('-c:a', 'aac') if sound else ()), path)
def rgba(path):
    return subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], check=True, capture_output=True).stdout
e = Engine(sys.argv[1], file('data'))
def shown(at):
    path = file('frame.png'); e.run('file.exportFrame', path=path, time=round(at * FPS) * T // FPS); made = rgba(path); os.remove(path); return made
def number(at):
    """The number of the frame that is shown, from the place of the bar."""
    p = shown(at); row = (SH - 4) * SW; line = [p[(row + x) * 4] for x in range(SW)]; top = max(line); bright = [x for x, v in enumerate(line) if v > top * .7]
    return round((sum(bright) / len(bright) - 1.5) / 2 * (W / SW)) if top > 80 else None
SW, SH = W, H
def new(film, size=(W, H), **clip):
    global SW, SH
    SW, SH = size; e.run('file.newProject', name='U', force=True); item = e.run('file.import', paths=[film])['items'][0]
    e.run('file.newSequence', name='S', width=SW, height=SH, fps=FPS, video=3, audio=1); e.run('file.saveAs', path=file('edit.fcproj')); return item, place(item, **clip)
def place(item, at=0, source=1, long=2, track='V1'): return e.run('timeline.place', item=item, track=track, time=int(at * T), sourceIn=int(source * T), duration=int(long * T))['clips'][0]
def detail(clip): return e.ask('clip', clip=clip)['clip']
def put(clip, effect, **values):
    index = [x['effect'] for x in detail(clip)['effects']].index(effect)
    for k, v in values.items(): e.run('effects.setParam', clip=clip, effect=index, param=k, value=v)
def job(id, most=100):
    end = time.time() + most
    while time.time() < end:
        found = [j for j in e.run('jobs.list') if j['id'] == id]
        if found and found[0]['finished']: return found[0]
        time.sleep(.03)
    raise TimeoutError('the film')
def larger(clip, **more):
    done = job(e.ask('upscale.start', clip=clip, **{'way': 'fast', **more})['job'])
    if 'as large now' not in done['status']: raise RuntimeError(done['status'])
    return done
def apart(a, b):
    d = [abs(x - y) for x, y in zip(a[::3], b[::3])]; return sum(d) / max(len(d), 1)
def files(): return sorted(f for d, _, fs in os.walk(file('Upscaled')) for f in fs)
def newest(): return file('Upscaled', max(files(), key=lambda f: os.path.getmtime(file('Upscaled', f))))
def walk(bin): return [i for c in bin.get('children', []) for i in [c, *walk(c)]]
def probe(path): return subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name,width,height,nb_frames', '-of', 'csv=p=0', path], capture_output=True, text=True).stdout.strip()

counted(file('count.mp4')); counted(file('side.mp4'), more=('-metadata:s:v', 'rotate=90'))
if part in ('', 'same'):
    # Nothing but the points of the picture changes.
    item, clip = new(file('count.mp4')); sounds = e.run('sequence.inspect')['audio']; was = [shown(t / FPS) for t in (0, 7, 31, 59)]; numbers = [number(t / FPS) for t in range(0, 60, 3)]
    ok('the test can read the numbers of frames', numbers == list(range(30, 90, 3)), numbers)
    larger(clip, strength=0); now = [shown(t / FPS) for t in (0, 7, 31, 59)]
    ok('every moment shows the same frame', [number(t / FPS) for t in range(60)] == list(range(30, 90)))
    ok('a plain enlargement looks the same', max(apart(a, b) for a, b in zip(was, now)) < 2, [apart(a, b) for a, b in zip(was, now)])
    made = [f for f in files()]; ok('one film lies beside the edit, twice as large, with a second on each side', len(made) == 1 and probe(file('Upscaled', made[0])) == 'prores,640,360,120', (made, [probe(file('Upscaled', m)) for m in made]))
    ok('the sound is not touched', e.run('sequence.inspect')['audio'] == sounds)
    ok('and it can be undone in one step', e.ask('state')['undo'] == 'Upscale', e.ask('state')['undo'])
    # Zoomed, turned, with effects in points and a mask: in one edit as large as the film.
    def dressed(film, **how):
        item, clip = new(film, size=(640, 360)); e.run('effects.apply', clips=[clip], effect='gaussian_blur'); put(clip, 'gaussian_blur', blurriness=6); put(clip, 'motion', scale=170, rotation=12)
        index = [x['effect'] for x in detail(clip)['effects']].index('gaussian_blur'); e.run('masks.add', clip=clip, effect=index, shape='ellipse'); return clip
    clip = dressed(file('count.mp4')); was = [shown(t) for t in (.2, 1.5)]; size = e.ask('clip', clip=clip)['size']; larger(clip, strength=0, times=4); far = [apart(a, shown(t)) for a, t in zip(was, (.2, 1.5))]
    ok('effects, masks and movement stay where and as large as they were', max(far) < 2, far); ok('for the edit the picture is as large as before', e.ask('clip', clip=clip)['size'] == size, size)
    # Added afterwards, on both, they are the same too.
    put(clip, 'gaussian_blur', blurriness=14); put(clip, 'motion', scale=90); more = shown(.5); e.ask('clip.restore', clip=clip); far = apart(more, shown(.5)); ok('also those that are changed later', far < 2, far)
    # Keyframes are kept in the time of the file, which begins elsewhere in the larger one.
    counted(file('late.mp4'), seconds=8); item, clip = new(file('late.mp4'), source=5, long=2); e.run('effects.apply', clips=[clip], effect='gaussian_blur'); index = [x['effect'] for x in detail(clip)['effects']].index('gaussian_blur')
    e.run('masks.add', clip=clip, effect=index, shape='ellipse')
    for at, scale, blur in ((0, 100, 0), (1.9, 220, 30)):
        e.run('effects.addKeyframe', clip=clip, effect=0, param='scale', time=int(at * T), value=scale); e.run('effects.addKeyframe', clip=clip, effect=index, param='blurriness', time=int(at * T), value=blur); e.run('effects.addKeyframe', clip=clip, effect=index, mask=0, param='feather', time=int(at * T), value=blur * 2)
    was = [shown(t) for t in (.1, 1, 1.8)]; larger(clip, strength=0); far = [apart(a, shown(t)) for a, t in zip(was, (.1, 1, 1.8))]; ok('what is animated on a trimmed clip goes on as before', max(far) < 2.5 and apart(was[0], was[2]) > 8, (far, apart(was[0], was[2])))
    e.ask('clip.restore', clip=clip); far = [apart(a, shown(t)) for a, t in zip(was, (.1, 1, 1.8))]; ok('and with the original too', max(far) == 0, far)
    # Opened again, and after its file was read anew.
    item, clip = new(file('count.mp4')); larger(clip); was = shown(.5); e.run('file.save'); e.run('file.open', path=file('edit.fcproj')); ok('it is the same when the edit is opened again', apart(was, shown(.5)) < .01)
    it = e.run('sequence.inspect')['video'][0]['items'][0]; moved = file('moved.mov'); shutil.copy(newest(), moved); e.run('media.relink', item=it['item'], path=moved, force=True)
    far = apart(was, shown(.5)); ok('and when its file was moved', far < .01 and e.ask('clip', clip=it['clip'])['size']['width'] == W, far); e.run('edit.undo'); e.run('edit.redo'); ok('also after undo and redo', apart(was, shown(.5)) < .01)
if part in ('', 'times'):
    for name, do, wanted in (('a reversed clip', lambda c: e.run('clip.speedDuration', clips=[c], reverse=True), lambda t: 89 - t), ('a clip at half the speed', lambda c: e.run('clip.speedDuration', clips=[c], speed=50), lambda t: 30 + t // 2), ('a clip at twice the speed', lambda c: e.run('clip.speedDuration', clips=[c], speed=200), lambda t: 30 + 2 * t)):
        item, clip = new(file('count.mp4')); do(clip); long = detail(clip)['duration'] * FPS // T; ask = range(0, long, max(long // 8, 1)); was = [number(t / FPS) for t in ask]; larger(clip, strength=0); now = [number(t / FPS) for t in ask]
        ok(f'{name} shows the same frames', now == was and abs(was[1] - wanted(ask[1])) <= 1, (was, now))
    item, clip = new(file('count.mp4')); e.run('clip.frameHoldOptions', clips=[clip], hold='inPoint') if False else None; e.run('playhead.set', time=T); e.run('timeline.select', clips=[clip])
    try: e.run('clip.frameHold'); held = True
    except RuntimeError as why: held = False; print('     no frame hold here:', str(why)[:90])
    if held:
        clips = [i['clip'] for i in e.run('sequence.inspect')['video'][0]['items']]; last = clips[-1]; was = number(1.5); larger(last, strength=0); ok('a held frame stays the one it was', number(1.5) == was and was is not None, (was, number(1.5)))
    # The beginning and the end of a file, where there is no second before and after.
    item, clip = new(file('count.mp4'), source=0, long=4); larger(clip, strength=0); ok('a whole file keeps all its frames', [number(t / FPS) for t in (0, 1, 60, 118, 119)] == [0, 1, 60, 118, 119] and probe(newest()).endswith(',120'))
    # Afterwards it can be cut, trimmed by up to a second, and brought back as it is then.
    item, clip = new(file('count.mp4')); larger(clip, strength=0); e.run('timeline.razor', time=T, track='V1'); one, two = [i['clip'] for i in e.run('sequence.inspect')['video'][0]['items']]
    e.run('timeline.trim', clip=two, edge='out', time=int(2.5 * T)) if 'timeline.trim' in str(e.ask('commands')) else None
    was = [number(t / FPS) for t in (5, 40, 58)]; ok('the second part comes back', e.ask('clip.restore', clip=two)['result'] == {'clip': two}); ok('each part shows what it showed', [number(t / FPS) for t in (5, 40, 58)] == was == [35, 70, 88], was)
    ok('the other part is large still', 'Upscaled' in str(e.run('project.inspect')) or len(e.run('project.inspect')['root']['children']) == 3, e.run('project.inspect')); e.ask('clip.restore', clip=one)
    ok('after the last one the project is as it was', len(e.run('project.inspect')['root']['children']) == 2 and detail(one)['item'] == item and number(5 / FPS) == 35, e.run('project.inspect')['root']['children'])
if part in ('', 'kinds'):
    item, clip = new(file('side.mp4'), size=(180, 320)); was = shown(.5); larger(clip, strength=0); ok('a video from a phone stays upright', apart(was, shown(.5)) < 2.5, apart(was, shown(.5)))
    # Values of a camera or of HDR go through as they are and are read in the same way after.
    hdr = ('-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc', '-crf', '10', '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-tag:v', 'hvc1')
    counted(file('hdr.mp4'), sound=False, kind=hdr); item, clip = new(file('hdr.mp4')); was = shown(.5); larger(clip, strength=0); ok('HDR looks the same', apart(was, shown(.5)) < 2.5, apart(was, shown(.5)))
    item, clip = new(file('count.mp4')); e.run('clip.interpretFootage', items=[item], colorSpace='dlog-dgamut'); was = shown(.5); larger(clip, strength=0); ok('so does D-Log', apart(was, shown(.5)) < 2.5, apart(was, shown(.5)))
    clip = new(file('count.mp4'))[1]; item = detail(clip)['item']; id = e.ask('upscale.start', clip=clip, way='fast', strength=0)['job']; e.run('clip.interpretFootage', items=[item], colorSpace='dlog-dgamut'); was = shown(.5); job(id); ok('also when that was chosen while the film was made', apart(was, shown(.5)) < 2.5 and detail(clip)['item'] != item, apart(was, shown(.5)))
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=64x36:d=1', '-frames:v', 1, '-vf', 'format=gbrpf32le,exposure=exposure=3', '-c:v', 'exr', file('light.exr')); item, clip = new(file('light.exr'), source=0); refused('a picture brighter than white', lambda: e.ask('upscale.start', clip=clip), 'more light')
    # A picture, also an uneven one and with transparency.
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=322x182:d=1', '-frames:v', 1, '-vf', "format=rgba,scale=161:91,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(X,80),255,90)'", file('still.png'))
    item, clip = new(file('still.png'), source=0); was = shown(.5); larger(clip, strength=0); it = [f for f in files() if f.endswith('.png')]; ok('a picture becomes a picture', len(it) == 1 and probe(file('Upscaled', it[0])).startswith('png,322,182'), (it, probe(file('Upscaled', it[0])))); ok('and looks the same, with its transparency', apart(was, shown(.5)) < 2.5, apart(was, shown(.5)))
    ffmpeg('-f', 'lavfi', '-i', f'testsrc2=s={W}x{H}:r={FPS}:d=2', '-vf', "format=yuva444p10le,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lt(X,W/2),1023,300)'", '-c:v', 'prores_ks', '-profile:v', 4444, '-pix_fmt', 'yuva444p10le', file('clear.mov'))
    item, clip = new(file('clear.mov'), source=0, long=1); was = shown(.5); larger(clip, strength=0); ok('a film keeps its transparency', apart(was, shown(.5)) < 2.5, apart(was, shown(.5)))
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=3840x2160:r=30:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', file('uhd.mp4')); start = lambda c, **m: (lambda: e.ask('upscale.start', clip=c, **m)); item, clip = new(file('uhd.mp4'), source=0, long=1)
    refused('what is large already', start(clip), 'too large'); refused('and looking at it', lambda: e.ask('upscale.look', clip=clip, seconds=.1), 'too large')
    item, clip = new(file('count.mp4')); e.run('graphics.newText', text='Title', seconds=1, time=0); title = e.run('state.inspect')['selection'][0]; refused('a title', start(title), 'sharp at any size'); sound = [i['clip'] for t in e.run('sequence.inspect')['audio'] for i in t['items']][0]; refused('a sound', start(sound), 'no picture')
    refused('three times', start(clip, times=3), '2 or 4'); refused('another way', start(clip, way='magic'), 'model or fast'); refused('a clip that is gone', start(99999), 'gone'); larger(clip); refused('a second time', start(clip), 'larger already')
    refused('details that Cutline keeps', lambda: e.run('metadata.set', item=detail(clip)['item'], fields={'Cutline Larger': '{}'}), 'keeps this detail'); e.run('edit.undo'); os.rename(file('count.mp4'), file('away.mp4'))
    refused('a file that is away', start(clip), 'count.mp4'); os.rename(file('away.mp4'), file('count.mp4'))
if part in ('', 'work'):
    counted(file('long.mp4'), seconds=8, sound=False); shutil.rmtree(file('Upscaled'), ignore_errors=True)
    item, clip = new(file('long.mp4'), long=6); was = shown(1); id = e.ask('upscale.start', clip=clip)['job']; time.sleep(.5); e.run('jobs.cancel', job=id); done = job(id); ok('it can be stopped, and leaves nothing', 'Stopped' in done['status'] and files() == [] and shown(1) == was, (done, files()))
    id = e.ask('upscale.start', clip=clip)['job']; time.sleep(.3); e.ask('upscale.pause', job=id, on=True); time.sleep(.6); refused('the same clip twice at once', lambda: e.ask('upscale.start', clip=clip), 'being made larger already'); state = lambda: [j for j in e.run('jobs.list') if j['id'] == id][0]; a = state()['done']; time.sleep(.8); b = state()['done']
    ok('it can wait', a == b and not state()['finished'] and e.ask('upscale.pause', job=id)['paused'], (a, b, state())); e.ask('upscale.pause', job=id, on=False); done = job(id); ok('and go on', 'as large now' in done['status'] and [number(t / FPS) for t in range(0, 120, 20)] == list(range(30, 150, 20)), done); refused('a job that is done cannot wait', lambda: e.ask('upscale.pause', job=id, on=True), 'done already')
    # Meanwhile the clip is trimmed, moved and gets an effect, which is fine.
    item, clip = new(file('long.mp4'), long=6); id = e.ask('upscale.start', clip=clip)['job']; e.run('timeline.move', moves=[{'clip': clip, 'track': 'V2', 'time': T}]); e.run('effects.apply', clips=[clip], effect='tint'); done = job(id); ok('a clip that is moved and dressed meanwhile keeps that', 'as large now' in done['status'] and detail(clip)['start'] == T and number(1) == 30 and any(x['effect'] == 'tint' for x in detail(clip)['effects']), (done, number(1)))
    # Two at once: the second waits for its turn, and can be stopped while it does.
    item, one = new(file('long.mp4'), long=3); two, three = place(item, at=3, long=2), place(item, at=5, long=1); ids = [e.ask('upscale.start', clip=c, way='fast')['job'] for c in (one, two, three)]; time.sleep(.4); waits = [j for j in e.run('jobs.list') if j['id'] == ids[1]][0]; e.run('jobs.cancel', job=ids[2]); last = job(ids[2], 3)
    ok('they are made one after the other', 'Waiting' in waits['status'] and 'Stopped' in last['status'] and all('as large now' in job(i)['status'] for i in ids[:2]) and len({detail(c)['item'] for c in (one, two, three)}) == 3, (waits, last))
    refused('a clip that shows something else than what was looked at', lambda: e.ask('upscale.start', clip=three, item=12345), 'something else')
    # Taken into another edit, in which the numbers of items are others.
    e.run('file.save'); shutil.copy(file('edit.fcproj'), file('first.fcproj')); new(file('count.mp4')); e.run('file.import', paths=[file('first.fcproj')]); seq = next((i for i in walk(e.run('project.inspect')['root']) if i.get('type') == 'Sequence' and i['item'] != e.run('project.inspect')['activeSequence']), None)
    if seq:
        e.run('sequence.open', item=seq['item']); mine = e.run('sequence.inspect')['video'][0]['items'][0]; e.ask('clip.restore', clip=mine['clip']); name = [i['name'] for i in walk(e.run('project.inspect')['root']) if i.get('item') == detail(mine['clip'])['item']]; ok('in another edit the original is found too', name == ['long.mp4'] and number(1) == 60, (name, number(1)))
    else: print('     a project cannot be taken into another here')
    count = len(files()); item, clip = new(file('long.mp4'), long=6); id = e.ask('upscale.start', clip=clip)['job']; e.run('timeline.select', clips=[clip]); e.run('edit.clear'); done = job(id); ok('one that is removed meanwhile leaves no film', 'gone' in done['status'] and len(files()) == count, (done, files()))
    item, clip = new(file('long.mp4'), long=6); id = e.ask('upscale.start', clip=clip)['job']; new(file('count.mp4')); done = job(id); ok('nothing is written into another project', 'Another project' in done['status'] and len(files()) == count, done)
    # The engine is closed in the middle.
    item, clip = new(file('long.mp4'), long=6); e.ask('upscale.start', clip=clip); time.sleep(.4); e.close(); ok('closing the engine leaves no half film', len(files()) == count, files()); e = Engine(sys.argv[1], file('data'))
if part in ('', 'meanwhile'):
    counted(file('long.mp4'), seconds=8, sound=False); counted(file('dark.mp4'), seconds=8, sound=False, more=('-metadata', 'title=other')); start = lambda c, **m: e.ask('upscale.start', clip=c, **{'way': 'model', **m})['job']
    # A file that somebody puts where the film goes is not ours, whether the work ends or is stopped.
    for what, ask, end in (('a film', 'upscale.start', False), ('a stopped film', 'upscale.start', True), ('a rasterized film', 'raster.start', False), ('a stopped rasterized film', 'raster.start', True)):
        folder = file('Upscaled' if 'upscale' in ask else 'Rasterized'); shutil.rmtree(folder, ignore_errors=True); item, clip = new(file('long.mp4'), long=6); was = shown(1); id = e.ask(ask, clip=clip)['job']; whole = next(os.path.join(folder, f) for f in os.listdir(folder) if '.part.' not in f); os.remove(whole); open(whole, 'w').write('mine')
        if end: e.run('jobs.cancel', job=id)
        done = job(id); left = sorted(os.listdir(folder)); ok(f'{what} leaves a file alone that took its name', os.path.exists(whole) and open(whole, 'rb').read() == b'mine' and len(left) == (1 if end else 2) and ('Stopped' in done['status']) == end, (done, left))
        if not end: ok('and gets another name', apart(was, shown(1)) < 3 and not any('.part.' in f for f in left), (left, apart(was, shown(1))))
    shutil.rmtree(file('Upscaled')); item, clip = new(file('long.mp4'), long=6); id = start(clip); half = next(f for f in files() if '.part.' in f); os.remove(file('Upscaled', half)); open(file('Upscaled', half), 'w').write('mine'); done = job(id)
    ok('so does the unfinished one', 'as large now' not in done['status'] and files() == [half] and os.path.exists(file('Upscaled', half)) and open(file('Upscaled', half), 'rb').read() == b'mine' and detail(clip)['item'] == item, (done, files())); shutil.rmtree(file('Upscaled'))
    # Another program writes the footage again.
    shutil.copy(file('long.mp4'), file('again.mp4')); item, clip = new(file('again.mp4'), long=6); id = start(clip); time.sleep(.3); shutil.copy(file('dark.mp4'), file('next.mp4')); os.replace(file('next.mp4'), file('again.mp4')); done = job(id); ok('footage that was written again is not replaced by the old one', 'changed meanwhile' in done['status'] and detail(clip)['item'] == item and files() == [], (done, files()))
    # A transition shows more of the clip than there is in the film by now.
    item, clip = new(file('long.mp4'), at=2, source=3, long=3); place(item, at=0, source=1, long=2); id = start(clip); e.run('sequence.applyVideoTransition', clip=clip, effect='cross_dissolve', edge='in', frames=90); done = job(id)
    ok('a transition that needs more than was made is not cut short', 'something else now' in done['status'] and detail(clip)['item'] == item, done)
    # Effects that look at other times of the clip find them.
    for effect, values in (('echo', {'time': -.75, 'count': 2}), ('echo', {'time': .75, 'count': 2}), ('posterize_time', {'rate': .25})):
        item, clip = new(file('long.mp4'), source=3, long=2); e.run('effects.apply', clips=[clip], effect=effect); put(clip, effect, **values); was = [shown(t) for t in (.1, 1, 1.8)]; larger(clip, strength=0); far = max(apart(a, shown(t)) for a, t in zip(was, (.1, 1, 1.8))); ok(f'{effect} {values} looks the same', far < 2.5, far)
    item, clip = new(file('long.mp4'), source=4, long=2); id = start(clip); e.run('effects.apply', clips=[clip], effect='echo'); put(clip, 'echo', time=-1.5, count=2); done = job(id); ok('one that was given meanwhile and looks further is not cut short', 'something else now' in done['status'] and detail(clip)['item'] == item, done)
if part in ('', 'model'):
    item, clip = new(file('count.mp4'), long=1); look = e.ask('upscale.look', clip=clip, seconds=.5); pictures = [base64.b64decode(look[k]['url'].split(',')[1]) for k in ('before', 'after')]
    ok('a part is shown before and after', look['to'] == {'width': 640, 'height': 360} and pictures[0] != pictures[1] and look['before']['width'] == look['after']['width'] == 640, {k: v for k, v in look.items() if k not in ('before', 'after', 'whole')}); ok('with the time and room it takes', look['frames'] == 90 and 0 < look['seconds'] < 60 and 1e6 < look['bytes'] < 1e8, look['seconds'])
    was = shown(.5); id = e.ask('upscale.start', clip=clip, times=4)['job']; time.sleep(1.2); helpers = subprocess.run(['pgrep', '-f', 'object-model ' + file('data')], capture_output=True, text=True).stdout.split(); [os.kill(int(p), signal.SIGKILL) for p in helpers]; done = job(id)
    ok('the model makes it larger, also when its program ends in the middle', 'as large now' in done['status'] and helpers, (done, helpers)); far = apart(was, shown(.5)); ok('the picture is the same one', far < 6, far); ok('and its frames too', [number(t / FPS) for t in (0, 11, 29)] == [30, 41, 59], [number(t / FPS) for t in (0, 11, 29)])
    ok('it is four times as large', probe(newest()) == 'prores,1280,720,90', probe(newest()))
    # Broad colours stay: the mean of large parts is that of the original.
    small, large = ([sum(p[(y * W + x) * 4 + c] for y in range(20, 140, 4) for x in range(x0, x0 + 80, 4)) / 600 for x0 in (0, 80, 160, 240) for c in range(3)] for p in (was, shown(.5))); ok('no colour shifts', max(abs(a - b) for a, b in zip(small, large)) < 2, (small, large))
e.close(); shutil.rmtree(root) if '--keep' not in sys.argv else print(root)
print('all fine' if not wrong else f'{len(wrong)} wrong: {wrong}'); sys.exit(bool(wrong))
