"""Starts the built app on a Mac, talks to it the way an agent does, and takes pictures.
python3 tests/mac/app.py <Cutline.app> <folder for the pictures>"""
import json, os, subprocess, sys, time

app, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
program = os.path.join(app, 'Contents/MacOS/cutline')
data = os.path.expanduser('~/Library/Application Support/studio.cutline.desktop')
sock = os.path.join(data, 'agent.sock')
os.makedirs(out, exist_ok=True)

def picture(name):
    subprocess.run(['screencapture', '-x', os.path.join(out, name + '.png')], check=False)

class Agent:
    """One agent, connected through the app's own helper."""
    def __init__(self):
        self.p = subprocess.Popen([program, '--agent-helper', sock], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.n = 0
    def ask(self, method, **params):
        self.n += 1
        self.p.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': self.n, 'method': method, 'params': params}) + '\n')
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())['result']
    def tool(self, name, **args):
        reply = self.ask('tools/call', name=name, arguments=args)
        text = reply['content'][0]['text']
        print(('  ok ' if not reply['isError'] else '  refused ') + name, text[:400], flush=True)
        return reply['isError'], text

log = open(os.path.join(out, 'app.log'), 'w')
running = subprocess.Popen([program], stdout=log, stderr=log)
try:
    for _ in range(60):
        if os.path.exists(sock): break
        assert running.poll() is None, 'the app ended at once'
        time.sleep(1)
    time.sleep(12)
    picture('1-start')
    agent = Agent()
    hello = agent.ask('initialize', protocolVersion='2025-06-18')
    tools = agent.ask('tools/list')['tools']
    print(hello['serverInfo'], len(tools), 'tools', flush=True)
    failed, text = agent.tool('get_project')
    assert not failed, text
    failed, text = agent.tool('add_title', text='Made on a Mac', start=0)
    assert not failed, text
    time.sleep(2)
    picture('2-title')
    # Nothing is recorded, so the live tools have to say so.
    failed, text = agent.tool('get_live_stream')
    assert not failed and 'Nothing is recorded' in text, text
    failed, text = agent.tool('listen_to_live')
    assert failed and 'Nothing is recorded' in text, text
    assert running.poll() is None, 'the app ended'
finally:
    running.terminate()
    log.close()
    print(open(log.name).read()[-2000:])
