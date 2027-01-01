"""Sources a camera recorded in a profile of its own: python3 engine/tests/profiles.py <engine>
They are converted once, the same after the edit is opened again and in an export, and grades stay free.
Needs ffmpeg."""
import os, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from client import Engine

root = tempfile.mkdtemp(prefix='cutline-profiles-'); failed = []; W, H = 320, 180
def ok(what, good, detail=''):
    print('ok  ' if good else 'FAIL', what, detail, flush=True)
    if not good: failed.append(what)
def patch(name, y, u, v):
    path = os.path.join(root, name + '.mp4')
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color=black:s={W}x{H}:r=30:d=2,format=yuv420p10le', '-vf', f'setrange=tv,lutyuv=y={y}:u={u}:v={v}',
        '-c:v', 'libx264', '-qp', '1', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', path], check=True); return path
def pixel(path):
    out = subprocess.run(['ffmpeg', '-v', 'error', '-ss', '0.5', '-i', path, '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709,format=rgb24,crop=2:2', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
    return list(out[:3])
def near(a, b, by=3): return all(abs(x - y) <= by for x, y in zip(a, b))
tables = os.path.join(root, 'Tables'); os.makedirs(tables); digest = 'a' * 64
with open(os.path.join(tables, digest + '.cube'), 'w') as f:
    f.write('LUT_3D_SIZE 2\n' + ''.join(f'{(n & 1) / 2} {(n >> 1 & 1) / 2} {(n >> 2) / 2}\n' for n in range(8)))
grey, colour = patch('grey', 408, 512, 512), patch('colour', 600, 460, 570)
e = Engine(sys.argv[1], os.path.join(root, 'data'))
def seen():
    _, w, h, _, _, rgba = e.frame(0.5, 1); i = (h // 2 * w + w // 2) * 4; return list(rgba[i:i + 3])
def adopt(path, profile, folder=tables):
    project = {'Id': 'p', 'Name': 'Edit', 'Width': W, 'Height': H, 'In': 0, 'Out': 0, 'Assets': [{'Id': 'a', 'Name': 'Drone', 'Duration': 2, 'Width': W, 'Height': H, 'HasAudio': False, 'Peaks': [], 'Profile': profile}],
        'Clips': [{'Id': f'c{n}', 'AssetId': 'a', 'Track': 1, 'Start': n, 'Offset': 0, 'Duration': 1, 'Volume': 1, 'FadeIn': 0, 'FadeOut': 0, 'X': .5, 'Y': .5, 'Scale': 1, 'Text': '', 'Color': '#ffffff', 'FontSize': 72} for n in (0, 1)]}
    return e.ask('adopt', project=project, paths={'a': path}, tables=folder)['result']['notes']
def export(name):
    path = os.path.join(root, name + '.mp4'); e.ask('export', path=path, format='h264')
    while (event := e.events.get(timeout=60)).get('event') != 'exported': pass
    return pixel(path)
adopt(colour, ''); plain = seen(); ok('without a profile a picture stays as it is', near(plain, pixel(colour)), (plain, pixel(colour)))
adopt(colour, 'dcinelike'); ok('D-Cinelike stays as it is', seen() == plain, seen())
adopt(grey, 'dlog'); ok('18 % grey in D-Log is 18 % grey', near(seen(), [118] * 3), seen())
adopt(colour, 'dlog'); logged = seen(); ok('D-Log looks as in the simple editor', near(logged, [241, 133, 92], 5), logged)
out = export('dlog'); ok('and the same in an export', near(out, logged, 4), out)
notes = adopt(colour, 'dlogm:' + digest); halved = seen(); ok('D-Log M goes through the chosen table, once', not notes and near(halved, [v / 2 for v in plain], 4), (halved, notes))
path = os.path.join(root, 'edit.fcproj'); e.run('file.saveAs', path=path); shutil.rmtree(tables)
out = export('dlogm'); ok('and the same in an export', near(out, halved, 4), out)
e.run('file.open', path=path); ok('and when it is opened again, even without the table file', near(seen(), halved, 1), seen())
notes = adopt(colour, 'dlogm:' + digest); ok('a missing table is told', any('Drone' in n for n in notes) and seen() == plain, notes)
e.close(); shutil.rmtree(root)
print('all profiles work' if not failed else f'{len(failed)} failed: {failed}'); sys.exit(bool(failed))
