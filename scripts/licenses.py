#!/usr/bin/env python3
"""Lists everything that is built into the editing engine, with its licence, in
engine/THIRD-PARTY.md. Fails when a package has no licence or one that has not been looked at."""
import json, os, re, subprocess, sys
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FINE = {'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Zlib', 'Unlicense', '0BSD', 'CC0-1.0', 'BSL-1.0',
        'Unicode-3.0', 'Unicode-DFS-2016', 'MIT-0', 'Apache-2.0 WITH LLVM-exception', 'OFL-1.1', 'CDLA-Permissive-2.0', 'NCSA',
        # Used unchanged as separate files, with the source named here, which is what it asks for.
        'MPL-2.0'}
meta = json.loads(subprocess.run(['cargo', 'metadata', '--format-version', '1', '--locked', '--filter-platform', 'aarch64-apple-darwin',
                                  '--manifest-path', os.path.join(root, 'engine', 'Cargo.toml')], check=True, capture_output=True).stdout)
packages = {p['id']: p for p in meta['packages']}
nodes = {n['id']: n for n in meta['resolve']['nodes']}
seen, todo = set(), [meta['resolve']['root']]
while todo:
    at = todo.pop()
    if at in seen: continue
    seen.add(at)
    # Only what ends up in the program, not what builds or tests it.
    todo += [d['pkg'] for d in nodes[at]['deps'] if any(k['kind'] is None for k in d['dep_kinds'])]
def fine(expression):
    any_of = [part.strip(' ()') for part in re.split(r'\s+OR\s+|/', expression)]
    return any(all(one.strip(' ()') in FINE for one in re.split(r'\s+AND\s+', part)) for part in any_of) or \
        all(w in FINE for w in re.findall(r'[A-Za-z0-9.\-]+(?: WITH [A-Za-z0-9.\-]+)?', expression) if w not in ('OR', 'AND'))
# Packages in this repository that come from somewhere else.
SOURCES = {'craft-trace': 'https://github.com/storytold/craft-libs'}
rows, bad = [], []
for p in sorted((packages[i] for i in seen if i != meta['resolve']['root']), key=lambda p: (p['name'], p['version'])):
    licence = p['license'] or ('see ' + p['license_file'] if p['license_file'] else '')
    if not p['license'] or not fine(p['license']): bad.append(f"{p['name']} {p['version']}: {licence or 'no licence'}")
    rows.append(f"| {p['name']} | {p['version']} | {licence} | {p['repository'] or SOURCES.get(p['name'], '')} |")
text = f"""# What the editing engine is made of

Cutline's editing engine is built on [FilmCraft](https://github.com/storytold/filmcraft) by the ArtCraft Team and the
FilmCraft contributors, used under the MIT licence in `LICENSE-FILMCRAFT`, with the changes listed in
[`patches`](patches/README.md). FilmCraft's name and logos are not part of
Cutline. The fonts built into it (Inter, Noto Serif, JetBrains Mono) are under the SIL Open Font License 1.1.

Object masks are found and followed by [EdgeTAM](https://github.com/facebookresearch/EdgeTAM) by Meta Platforms, Inc., converted to
Core ML by `scripts/edgetam.py` and otherwise unchanged, under the Apache License 2.0 in `models/edgetam/LICENSE`.

People and things are found by [YOLOX-tiny](https://github.com/Megvii-BaseDetection/YOLOX) by Megvii, Inc., converted to Core ML by
`scripts/yolox.py` and otherwise unchanged, under the Apache License 2.0 in `models/yolox/LICENSE`.

Pictures are made larger by [2xNomosUni_span_multijpg](https://github.com/Phhofm/models/releases/tag/2xNomosUni_span_multijpg) by
Philip Hofmann, under the [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/) licence. It was
changed: `scripts/span.py` merges its layers and converts it to Core ML. Its network is [SPAN](https://github.com/hongyuanyu/SPAN) by Cheng Wan
and others, under the Apache License 2.0. Both are in `models/span/LICENSE`.

Shapes are made by [craft-trace](https://github.com/storytold/craft-libs), under the MIT licence or the Apache License 2.0. Its
source is in `craft-trace`, unchanged and without its tests.

This list is made by `scripts/licenses.py` from the engine's lock file. {len(rows)} packages.

| Package | Version | Licence | Source |
| --- | --- | --- | --- |
""" + '\n'.join(rows) + '\n'
open(os.path.join(root, 'engine', 'THIRD-PARTY.md'), 'w').write(text)
print(len(rows), 'packages')
if bad: sys.exit('Look at these licences first:\n' + '\n'.join(bad))
