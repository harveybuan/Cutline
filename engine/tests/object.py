"""Checks Object Mask against the built engine, with the model and shots of the demo video.
python3 engine/tests/object.py <cutline-engine>   (needs ffmpeg to cut the shots)"""
import os, shutil, signal, subprocess, sys, tempfile, threading, time
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
W, H = 1280, 540
root = tempfile.mkdtemp(prefix='cutline-object-')
demo = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'docs', 'media', 'cutline-demo.mp4')
def sh(*a): return subprocess.run(a, check=True, capture_output=True).stdout
def shot(name, at, crop, *more, sound=False):
    path = os.path.join(root, name)
    sh('ffmpeg', '-v', 'error', '-ss', str(at), '-i', demo, '-frames:v', '1', '-vf', f'crop={crop},scale={W}:{H}:flags=lanczos', path + '.png')
    sh('ffmpeg', '-v', 'error', '-loop', '1', '-i', path + '.png', *(['-f', 'lavfi', '-i', 'sine=440'] if sound else []), '-t', '3', '-r', '30', *more, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path)
    return path
girl = shot('girl.mp4', 8, '1068:450:402:182', sound=True)
side = shot('side.mp4', 44, '984:436:302:194')
# The same picture as a phone keeps it: lying down, with a note to turn it.
turned = os.path.join(root, 'turned.mp4')
sh('ffmpeg', '-v', 'error', '-i', girl, '-an', '-vf', 'transpose=2', '-c:v', 'libx264', '-preset', 'ultrafast', os.path.join(root, 'lying.mp4'))
sh('ffmpeg', '-v', 'error', '-display_rotation:v:0', '-90', '-i', os.path.join(root, 'lying.mp4'), '-c', 'copy', turned)

bad = []
def ok(what, good, detail=''):
    print(('ok   ' if good else 'FAIL ') + what, '' if good else detail, flush=True)
    if not good: bad.append(what)
def refused(what, call, words):
    try: call()
    except RuntimeError as e: ok(what, words in str(e), str(e))
    else: ok(what, False, 'was allowed')
e = Engine(sys.argv[1], os.path.join(root, 'data'))
def sequence(film, **size):
    e.run('file.newProject', name='O', force=True)
    item = e.run('file.import', paths=[film])['items'][0]
    e.run('file.newSequence', name='S', width=size.get('w', W), height=size.get('h', H), fps=30, video=2, audio=1)
    return e.run('timeline.place', item=item, track='V1', time=0, sourceIn=0, duration=2 * T)['clips']
def picture(at=1.):
    _, w, h, _, _, f = e.frame(at, 1.)
    return w, h, f
def pixel(p, x, y): w, h, f = p; i = (int(y * h) * w + int(x * w)) * 4; return tuple(f[i:i + 4])
def near(a, b, by=6): return all(abs(x - y) <= by for x, y in zip(a, b))
def box(x0, y0, x1, y1, w=W, h=H): return [[x0 * w, y0 * h, 2], [x1 * w, y1 * h, 3]]
GIRL, FACE, ROCK, SKY = box(.33, .1, .74, 1.), (.55, .5), (.05, .2), (.85, .2)
def effects(clip): return e.ask('clip', clip=clip)['clip']['effects']

clip, sound = sequence(girl)
plain = picture()
start = time.time(); found = e.ask('object.find', clip=clip, seconds=1, clicks=GIRL); first = time.time() - start
ok(f'a box finds the girl ({found["share"]:.0%} of the picture, {first:.1f} s with preparing the model)', .14 < found['share'] < .19 and found['part'] is None, found['share'])
points = [len(o['path']['vertices']) for o in found['outlines']]
ok(f'with an outline that can be edited ({points} points)', len(points) <= 4 and max(points) <= 90, points)
start = time.time(); e.ask('object.find', clip=clip, seconds=1, clicks=GIRL + [[FACE[0] * W, FACE[1] * H, 1]]); more = time.time() - start
start = time.time(); e.ask('object.find', clip=clip, seconds=1, clicks=GIRL); again = time.time() - start
ok(f'another click takes {more * 1000:.0f} ms, going back {again * 1000:.0f} ms', more < 1 and again < .2)
parts = [e.ask('object.find', clip=clip, seconds=1, part=p, clicks=[[FACE[0] * W, FACE[1] * H, 1]]) for p in range(3)]
ok('one click has a small, a middle and a large answer', [p['part'] for p in parts] == [0, 1, 2] and parts[0]['share'] < parts[2]['share'], [p['share'] for p in parts])
ok('looking changes nothing', not e.ask('state')['dirty'] or near(pixel(picture(), *FACE), pixel(plain, *FACE), 0))
undo = e.ask('state')['undo']

done = e.ask('object.mask', clip=clip, seconds=1, clicks=GIRL, use='cutout')
cut = picture()
ok('cutting out keeps the girl and nothing else', near(pixel(cut, *FACE), pixel(plain, *FACE)) and pixel(cut, *ROCK)[3] == 0 and pixel(cut, *SKY)[3] == 0, [pixel(cut, *p) for p in (FACE, ROCK, SKY)])
ok('the bottom edge is not soft', pixel(cut, .55, .997)[3] > 250, pixel(cut, .55, .997))
e.run('edit.undo')
ok('one undo takes all of it back', e.ask('state')['undo'] == undo and picture() == plain, e.ask('state')['undo'])
e.ask('object.mask', clip=clip, seconds=1, clicks=GIRL, use='cutout', outside=True)
rest = picture()
ok('everything else is the other way round', pixel(rest, *FACE)[3] == 0 and near(pixel(rest, *ROCK), pixel(plain, *ROCK)) and near(pixel(rest, *SKY), pixel(plain, *SKY)))
e.run('edit.undo')
before = len(effects(clip))
for use, effect in (('blur', 'gaussian_blur'), ('pixelate', 'mosaic'), ('colour', 'lumetri')):
    done = e.ask('object.mask', clip=clip, seconds=1, clicks=GIRL, use=use)
    last = effects(clip)[done['result']['effect']]
    ok(f'{use} puts the mask on {effect}', last['effect'] == effect and len(last['masks']) == done['result']['masks'] >= 1)
    if use != 'colour': ok(f'and {use} leaves the sky alone', near(pixel(picture(), *SKY), pixel(plain, *SKY), 2) and not near(pixel(picture(), .52, .42), pixel(plain, .52, .42), 1))
    e.run('edit.undo')
ok('and nothing of them is left', len(effects(clip)) == before)
e.run('effects.apply', clips=[clip], effect='tint')
e.ask('object.mask', clip=clip, seconds=1, clicks=GIRL, use=len(effects(clip)) - 1)
ok('an effect that is there can take the mask', len(effects(clip)[-1]['masks']) >= 1)
e.run('edit.undo'); e.run('edit.undo')

refused('a click beside the picture', lambda: e.ask('object.find', clip=clip, seconds=1, clicks=[[-5, 10, 1]]), 'beside')
refused('only clicks that take away', lambda: e.ask('object.find', clip=clip, seconds=1, clicks=[[50, 10, 0]]), 'object first')
refused('a moment without the clip', lambda: e.ask('object.find', clip=clip, seconds=2.5, clicks=GIRL), 'playhead')
refused('a use nobody knows', lambda: e.ask('object.mask', clip=clip, seconds=1, clicks=GIRL, use='eat'), 'use must be')
refused('motion, which has no masks', lambda: e.ask('object.mask', clip=clip, seconds=1, clicks=GIRL, use=[x['effect'] for x in effects(clip)].index('motion')), 'no masks')
refused('a sound clip', lambda: e.ask('object.mask', clip=sound, seconds=1, clicks=GIRL, use='blur'), 'picture')
e.run('timeline.setTrack', track='V1', locked=True)
refused('a locked track', lambda: e.ask('object.mask', clip=clip, seconds=1, clicks=GIRL, use='blur'), 'locked')
e.run('timeline.setTrack', track='V1', locked=False)
ok('and none of that changed the edit', len(effects(clip)) == before)

helpers = lambda: [int(p) for p in subprocess.run(['pgrep', '-P', str(e.p.pid)], capture_output=True, text=True).stdout.split()]
ok('the model is in a program of its own', len(helpers()) == 1, helpers())
memory = int(sh('ps', '-o', 'rss=', '-p', str(helpers()[0]))) / 1024
os.kill(helpers()[0], signal.SIGKILL); time.sleep(.2)
start = time.time(); back = e.ask('object.find', clip=clip, seconds=1, clicks=box(.34, .1, .74, 1.)); back_in = time.time() - start
ok(f'when it is killed, the next question starts it again ({back_in:.1f} s; it used {memory:.0f} MB)', .14 < back['share'] < .19)

# What happens to the edit while the model works. A stopped helper holds the answer back.
def later(**params):
    got = []
    def ask():
        try: got.append(e.ask('object.mask', clip=clip, seconds=1, use='blur', **params))
        except RuntimeError as why: got.append(str(why))
    thread = threading.Thread(target=ask); thread.start(); time.sleep(.3)
    return thread, got
os.kill(helpers()[0], signal.SIGSTOP)
thread, got = later(clicks=box(.32, .1, .74, 1.))
other = e.run('file.import', paths=[side])['items'][0]
e.run('timeline.place', item=other, track='V1', time=0, sourceIn=0, duration=2 * T)
os.kill(helpers()[0], signal.SIGCONT); thread.join()
ok('an answer for a clip that is gone meanwhile is dropped', isinstance(got[0], str) and 'gone' in got[0], got)
e.run('edit.undo'); os.kill(helpers()[0], signal.SIGSTOP)
thread, got = later(clicks=box(.31, .1, .74, 1.))
e.run('timeline.slip', clip=clip, deltaFrames=10)
os.kill(helpers()[0], signal.SIGCONT); thread.join()
ok('and so is one for a clip that shows another moment now', isinstance(got[0], str) and 'changed meanwhile' in got[0], got)
e.run('edit.undo'); ok('without a trace', len(effects(clip)) == before)
e.ask('play'); thread, got = later(clicks=box(.3, .1, .74, 1.)); waited = not got; e.ask('pause'); thread.join()
ok('while the edit plays the model waits', waited and isinstance(got[0], dict), (waited, got)); e.run('edit.undo')

# The same object, whatever was done to the clip.
def frame_box(x0, y0, x1, y1): return [[x0, y0, 2], [x1, y1, 3]]
e.run('effects.setParam', clip=clip, effect='motion', param='scale', value=50)
e.run('effects.setParam', clip=clip, effect='motion', param='position', value=[W * .25, H * .25])
small = e.ask('object.find', clip=clip, seconds=1, frame=True, clicks=frame_box(.165, .05, .37, .5))
ok('a smaller, moved clip, clicked in the picture of the edit', abs(small['share'] - found['share']) < .02, (small['share'], found['share']))
e.run('effects.setParam', clip=clip, effect='motion', param='rotation', value=180)
spun = e.ask('object.find', clip=clip, seconds=1, frame=True, clicks=frame_box(.13, .0, .335, .45))
ok('turned upside down', abs(spun['share'] - found['share']) < .02, (spun['share'], found['share']))
refused('a click in the empty part', lambda: e.ask('object.find', clip=clip, seconds=1, frame=True, clicks=[[.9, .9, 1]]), 'beside')
clip, = sequence(turned)
phone = e.ask('object.find', clip=clip, seconds=1, frame=True, clicks=frame_box(.33, .1, .74, 1.))
e.ask('object.mask', clip=clip, seconds=1, frame=True, clicks=frame_box(.33, .1, .74, 1.), use='cutout')
cut = picture()
ok('a video from a phone that is turned', abs(phone['share'] - found['share']) < .03 and pixel(cut, *FACE)[3] > 250 and pixel(cut, *ROCK)[3] == 0, (phone['share'], pixel(cut, *FACE), pixel(cut, *ROCK)))

# A detailed mask must not make playback crawl.
clip, = sequence(side, w=1920, h=1080)
e.run('effects.setParam', clip=clip, effect='motion', param='scale', value=150)
def speed():
    took = []
    for i in range(20):
        start = time.time(); e.frame((i + 1) / 30 + .0001, .5); took.append((time.time() - start) * 1000)
    return sorted(took)[10]
e.run('effects.apply', clips=[clip], effect='gaussian_blur'); e.run('effects.setParam', clip=clip, effect='gaussian_blur', param='blurriness', value=18)
e.run('masks.add', clip=clip, effect='gaussian_blur', shape='ellipse'); simple = speed(); e.run('edit.undo'); e.run('edit.undo'); e.run('edit.undo')
e.ask('object.mask', clip=clip, seconds=1, clicks=box(.6, .25, .99, 1.), use='blur'); detailed = speed()
ok(f'a picture with the mask takes {detailed:.0f} ms, with a plain ellipse {simple:.0f} ms', detailed < max(simple * 2, 33))
pid = helpers()[0]

# People and things that are found without a click.
def inside(a, b): w = max(0, min(a[2], b[2]) - max(a[0], b[0])); h = max(0, min(a[3], b[3]) - max(a[1], b[1])); size = lambda c: (c[2] - c[0]) * (c[3] - c[1]); return w * h / (size(a) + size(b) - w * h)
clip, sound = sequence(girl); before = e.ask('state')['undo']
refused('the sound of the same film has no people to be seen', lambda: e.ask('object.subjects', clip=sound, seconds=1), 'no picture')
start = time.time(); all_ = e.ask('object.subjects', clip=clip, seconds=1)['subjects']; first = time.time() - start
girl_box = [.34 * W, .12 * H, .79 * W, 1. * H]; person = all_[0]
ok(f"the girl is found as a {person['kind']}, {person['sure']:.0%} sure ({first:.1f} s with opening the model)", person['kind'] == 'person' and person['sure'] > .8 and inside(person['box'], girl_box) > .75, all_)
x0, y0, x1, y1 = person['box']; taken = e.ask('object.find', clip=clip, seconds=1, clicks=[[x0, y0, 2], [x1, y1, 3]])
ok('and its box is enough to choose the girl', abs(taken['share'] - found['share']) < .02, (taken['share'], found['share']))
start = time.time(); e.ask('object.subjects', clip=clip, seconds=1.5); next_ = time.time() - start
ok(f'another picture takes {next_ * 1000:.0f} ms, and nothing is changed', next_ < .5 and e.ask('state')['undo'] == before)
e.run('effects.setParam', clip=clip, effect='motion', param='scale', value=50); e.run('effects.setParam', clip=clip, effect='motion', param='position', value=[W * .25, H * .25])
part = e.ask('object.subjects', clip=clip, seconds=1, frame=True)['subjects'][0]['box']
ok('in the picture of the edit it is where the clip was moved to', inside([v * s for v, s in zip(part, (W, H, W, H))], [v / 2 for v in person['box']]) > .97, (part, person['box']))
e.run('effects.setParam', clip=clip, effect='motion', param='position', value=[W * 3, H * 3]); ok('what is not seen in the edit is not told', e.ask('object.subjects', clip=clip, seconds=1)['subjects'] == [])
clip = sequence(girl)[0]; item = e.ask('clip', clip=clip)['clip']['item']; e.run('effects.setParam', clip=clip, effect='motion', param='rotation', value=45)
x0, y0, x1, y1 = e.ask('object.subjects', clip=clip, seconds=1)['subjects'][0]['box']; leaning = e.ask('object.find', clip=clip, seconds=1, clicks=[[x0, y0, 2], [x1, y1, 3]])
ok('on a clip that leans the same person is chosen', abs(leaning['share'] - found['share']) < .02, leaning['share'])
e.run('clip.interpretFootage', items=[item], pixelAspect=[4, 3]); wide = e.ask('clip', clip=clip)['size']
ok('and the page hears how wide its pixels are', abs(wide['par'] - 4 / 3) < 1e-6, wide)
clip = sequence(turned, w=H, h=W)[0]; tall = [s for s in e.ask('object.subjects', clip=clip, seconds=1)['subjects'] if s['kind'] == 'person']
ok('a video from a phone, turned the right way, has the girl too', tall and all(0 <= v <= 1280 for v in tall[0]['box']), tall)
size = e.ask('clip', clip=clip)['size']; ok('the page is told how large a clip is', size == {'width': W, 'height': H, 'par': 1.0}, size)
# A camera's conversion is for the whole picture, and the object gets colours of its own after it.
table = os.path.join(root, 'half.cube')
with open(table, 'w') as f: f.write('LUT_3D_SIZE 2\n' + ''.join(f'{(n & 1) / 2} {(n >> 1 & 1) / 2} {(n >> 2) / 2}\n' for n in range(8)))
other = sequence(girl)[0]; e.run('lumetri.setInputLut', clip=other, path=table); half = pixel(picture(), *SKY)
done = e.ask('object.mask', clip=other, seconds=1, clicks=GIRL, use='colour')['result']
grades = [(i, len(x.get('masks', []))) for i, x in enumerate(effects(other)) if x['effect'] == 'lumetri']
ok('the conversion of a camera stays on the whole picture', near(pixel(picture(), *SKY), half, 1) and len(grades) == 2 and grades[0][1] == 0 and grades[1] == (done['effect'], done['masks']), (grades, done, half))
e.close(); time.sleep(.5)
ok('the helper ends with the engine', subprocess.run(['ps', '-p', str(pid)], capture_output=True).returncode != 0)
shutil.rmtree(root)
print('all fine' if not bad else f'{len(bad)} failed'); sys.exit(1 if bad else 0)
