"""Smoke-test both engines in a Kiro profile after installation or upgrade."""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

repo = Path(__file__).resolve().parents[2]
extensions = Path(sys.argv[1]).resolve()
version = json.loads((repo / 'package.json').read_text(encoding='utf8'))['version']
registry = json.loads((extensions / 'extensions.json').read_text(encoding='utf8'))


def installed(name):
    # Kiro keeps superseded versions on disk until the next cleanup.
    matches = [item for item in registry if item['identifier']['id'].lower() == 'yuanhaoliu.' + name]
    assert len(matches) == 1, name
    location = (extensions / matches[0]['relativeLocation']).resolve()
    assert location.parent == extensions
    package = json.loads((location / 'package.json').read_text(encoding='utf8'))
    assert package['version'] == matches[0]['version']
    assert package['publisher'] == 'YuanhaoLiu' and package['name'] == name
    print(name, package['version'], flush=True)
    return location, package


root, manifest = installed('kiro-chat-translator')
assert manifest['version'] == version, 'Gallery does not yet serve ' + version
encoder, _ = installed('m2m100-418m-encoder')
assert (encoder / 'encoder_model_quantized.onnx').is_file()
for part in ['inline/button.js', 'inline/bridge.js']:
    assert (root / part).read_text(encoding='utf8') == (repo / part).read_text(encoding='utf8'), part

# Use the downloaded JS, model files and native binaries. Simulate VS Code RPC only.
proc = subprocess.Popen(['node', 'test/inline/stream.cjs'], cwd=repo,
                        env=dict(os.environ, KT_EXTENSION_ROOT=str(root), KT_ENCODER_ROOT=str(encoder)),
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE)


def translate(key, text):
    start = time.monotonic()
    req = dict(type='kiroTranslate.inline', id=key, text=text, layout='flow-2')
    proc.stdin.write((json.dumps(req) + '\n').encode())
    proc.stdin.flush()
    updates = []
    for line in proc.stdout:
        if not line.startswith(b'{'):
            continue
        reply = json.loads(line)
        assert reply['id'] == key and not reply.get('error'), reply
        elapsed = round((time.monotonic() - start) * 1000)
        if reply['type'] == 'kiroTranslate.delta':
            updates.append(elapsed)
            continue
        assert reply['type'] == 'kiroTranslate.result', reply
        result = reply['data']
        assert not result.get('fallback') and not result.get('lowMemory'), result
        print(key, 'first ms', updates[0] if updates else elapsed, 'total ms', elapsed,
              'updates', len(updates), result['html'][:85], flush=True)
        return result['html'], len(updates)
    raise RuntimeError('Translation process stopped')


try:
    sample = 'The microphone records audio at a sampling rate of 16 kHz.'
    html, _ = translate('english', sample + '\n\n`return 42` $x^2$.')
    assert all(x in html for x in ['麦克风', '16', '<code>return 42</code>', 'class="katex"']), html
    msg = '\n\n'.join(f'Please check whether device {n} can record audio.' for n in range(1, 25))
    html, count = translate('long', msg)
    assert count > 1 and html.count('<p>') == 24 and '24' in html, html
    html, _ = translate('japanese', '今日はいい天気です。こんにちは、世界！')
    assert '天气' in html and '世界' in html and 'こんにちは' not in html, html
finally:
    proc.stdin.close()
    proc.wait(timeout=30)
assert proc.returncode == 0
