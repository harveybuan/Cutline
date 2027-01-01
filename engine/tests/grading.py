"""Checks that a graded edit is drawn fast on the monitor and close to the exact picture.
python3 engine/tests/grading.py <cutline-engine> [an older engine whose exact frames must match]"""
import os, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
root = tempfile.mkdtemp(prefix='cutline-grade-')
def sh(*a): return subprocess.run(a, check=True, capture_output=True).stdout
# A test card. The small one is blurred: hard edges of colour differ a little on the two paths, graded or not.
def film(name, source, size, seconds, more=''):
    path = os.path.join(root, name)
    sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'{source}=s={size}:r=30:d={seconds}{more}', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', path)
    return path
small, large = film('small.mp4', 'testsrc2', '640x360', 1, ',gblur=12'), film('large.mp4', 'testsrc2', '1920x1080', 7)
cube = os.path.join(root, 'warm.cube')
with open(cube, 'w') as f:
    f.write('LUT_3D_SIZE 17\n')
    for i in range(17 ** 3):
        r, g, b = (i % 17) / 16, (i // 17 % 17) / 16, (i // 289) / 16
        f.write(f'{min(1, r ** .85):.6f} {g:.6f} {b ** 1.2 * .9:.6f}\n')
def sets(**values): return lambda e, c: [e.run('effects.setParam', clip=c, effect='lumetri', param=k, value=v) for k, v in values.items()]
GRADES = {
    'look LUT': lambda e, c: e.run('lumetri.setLook', clip=c, path=cube),
    'two LUTs': lambda e, c: (e.run('lumetri.setLook', clip=c, path=cube), e.run('lumetri.setInputLut', clip=c, path=cube)),
    'wheels': sets(wheel_shadows=[-.3, .2], wheel_shadows_l=12, wheel_highlights=[.25, .1]),
    'curves': sets(curve_luma=[[0, 0], [.25, .18], [.75, .84], [1, 1]], curve_blue=[[0, .05], [1, .93]]),
    # The vignette comes before these.
    'vignette and wheels': lambda e, c: (GRADES['wheels'](e, c), sets(vignette_amount=-4)(e, c)),
    'everything': lambda e, c: (GRADES['two LUTs'](e, c), GRADES['wheels'](e, c), GRADES['curves'](e, c), sets(hsl_on=True, hsl_hue=25, hsl_hue_range=40, hsl_sat=40, exposure=.2, contrast=15)(e, c)),
}
def graded(program, name, film, w, h):
    e = Engine(program, tempfile.mkdtemp(dir=root))
    e.run('file.newProject', name='G', force=True)
    item = e.run('file.import', paths=[film])['items'][0]
    e.run('file.newSequence', name='S', width=w, height=h, fps=30, video=2, audio=1)
    clip = e.run('timeline.place', item=item, track='V1', time=0, sourceIn=0, duration=(1 if w < 1000 else 7) * T)['clips'][0]
    if name != 'plain': e.run('effects.apply', clips=[clip], effect='lumetri'); GRADES[name](e, clip)
    return e
def exact(e, name):
    path = os.path.join(root, f'{name}.png')
    if os.path.exists(path): os.remove(path)
    e.run('file.exportFrame', path=path, time=T // 2)
    return sh('ffmpeg', '-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
bad = []
def ok(what, good):
    print(('ok   ' if good else 'FAIL ') + what, flush=True)
    if not good: bad.append(what)
def gap(shown, true):
    """Mean, and what 999 of 1000 values stay within."""
    gaps = sorted(abs(shown[i // 3 * 4 + i % 3] - true[i]) for i in range(0, len(true), 7))
    return sum(gaps) / len(gaps), gaps[int(len(gaps) * .999)]
# The graphics chip reads colour from a video a little differently. A grade may add only so much to that.
e = graded(sys.argv[1], 'plain', small, 640, 360)
usual = gap(e.frame(.5, 1.)[5], exact(e, 'plain')); e.close()
print(f'     ungraded: mean {usual[0]:.2f}, 99.9 % within {usual[1]} of 255')
for name in GRADES:
    e = graded(sys.argv[1], name, small, 640, 360)
    moving = e.frame(.5, 1.)[5]
    # Nothing follows, so the exact picture does.
    resting = e.frames.get(timeout=5)[5]
    true = exact(e, 'new')
    for what, shown, more in (('moving', moving, 4), ('resting', resting, 2)):
        mean, most = gap(shown, true)
        ok(f'{name}, {what}: mean {mean:.2f}, 99.9 % within {most} of 255', mean < usual[0] + .25 and most <= usual[1] + more)
    e.close()
    if len(sys.argv) > 2:
        old = graded(sys.argv[2], name, small, 640, 360)
        ok(f'{name}: the exact picture is what it was', exact(old, 'old') == true)
        old.close()
for name in ['plain', *GRADES]:
    e = graded(sys.argv[1], name, large, 1920, 1080)
    e.frame(0, 1.)
    runs = []
    # Other programs on this Mac slow some runs down, so the worst of the three does not count. Every run has frames of
    # its own, because pictures that were drawn are kept.
    for turn in range(3):
        took = []
        for i in range(60):
            start = time.time(); e.frame((turn * 60 + i + 1) / 30 + .0001, 1.); took.append((time.time() - start) * 1000)
        took.sort(); runs.append((took[56], took[30]))
    late, usually = sorted(runs)[1]
    ok(f'{name}: 1080p in {usually:.0f} ms, 95 of 100 within {late:.0f} ms', name == 'plain' or late <= 33)
    e.close()
shutil.rmtree(root)
sys.exit(1 if bad else 0)
