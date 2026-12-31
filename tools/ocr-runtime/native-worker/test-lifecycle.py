"""Exercise the real standalone worker; uses only synthetic fixtures."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import queue
import shutil
import struct
import subprocess
import threading
import time
import uuid

parser=argparse.ArgumentParser()
parser.add_argument('--worker',type=Path,required=True)
parser.add_argument('--models',type=Path,required=True)
parser.add_argument('--report',type=Path,required=True)
parser.add_argument('--ensemble', action='store_true', help='Require the active Windows ensemble and its pinned Tesseract libraries')
args=parser.parse_args()
worker=args.worker.resolve()
models=args.models.resolve()
output=Path('tmp')/f'native-ocr-lifecycle-{uuid.uuid4().hex}'
output.mkdir(parents=True)
image=Path('tests/fixtures/ocr/phase-6/clean-fr.png').resolve()
if not image.is_file():
    manifest=json.loads(Path('tests/fixtures/ocr/corpus-manifest.json').read_text(encoding='utf-8'))
    image=Path(next(case['input'] for case in manifest['cases'] if case['id']=='clean-fr-1')).resolve()
digest=lambda file:hashlib.sha256(file.read_bytes()).hexdigest()
original=digest(image)
environment={**os.environ,'MC_NATIVE_ORT_DLL':'must-not-be-used','MC_NATIVE_TRACE':''}
loaded_modules=[]

runtime_pins = {}
if args.ensemble:
    assert worker.name == 'mc-ocr-ensemble.exe'
    assert not args.worker.parent.is_junction() and not args.worker.is_symlink()
    runtime_pins = json.loads((Path(__file__).resolve().parents[1] /
        'native-ensemble/legal/runtime/ranges.json').read_bytes())['windows-x64']
    assert len(runtime_pins) == 29 and 'onnxruntime.dll' in runtime_pins
    for name, pin in runtime_pins.items():
        file = worker.parent / name
        assert file.resolve() == file and file.is_file(), name
        assert file.stat().st_size == pin['bytes'] and digest(file) == pin['sha256'], name

def check_modules(process, indic=False):
    script=("[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); "
        f"@(Get-Process -Id {process.pid}).Modules | "
        "Select-Object ModuleName,FileName | ConvertTo-Json -Compress")
    query=subprocess.run(['powershell.exe','-NoProfile','-Command',script],capture_output=True,
        text=True,encoding='utf-8',check=True,timeout=30,creationflags=subprocess.CREATE_NO_WINDOW)
    modules=json.loads(query.stdout)
    if isinstance(modules,dict):modules=[modules]
    system = (Path(os.environ['SystemRoot']) / 'System32').resolve()
    expected = {dll: system / dll for dll in ('msvcp140.dll', 'msvcp140_1.dll',
                                          'vcruntime140.dll', 'vcruntime140_1.dll')}
    expected['onnxruntime.dll'] = worker.parent / 'onnxruntime.dll'
    if args.ensemble:
        expected[worker.name] = worker
        if indic:
            expected.update({Path(name).name.lower(): worker.parent / name for name in runtime_pins})
    seen = set()
    for item in modules:
        name = item['ModuleName'].lower()
        file = Path(item['FileName']).resolve()
        if name in expected:
            assert name not in seen and file == expected[name], name
            seen.add(name)
        else:
            assert not name.startswith(('msvcp140','vcruntime140','onnxruntime')), name
            if args.ensemble:
                assert file.is_relative_to(system), name
    assert seen == set(expected), set(expected) - seen
    loaded_modules.append([{'ModuleName': name, 'FileName': 'System32/' + name if file.parent == system
                            else file.relative_to(worker.parent).as_posix()}
                           for name, file in sorted(expected.items())])

def start(executable=worker):
    process=subprocess.Popen([str(executable),'--serve','--models',str(models),'--provider','cpu'],
        stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',
        env=environment,creationflags=subprocess.CREATE_NO_WINDOW)
    messages=queue.Queue()
    def read():
        for line in process.stdout:
            messages.put(json.loads(line))
    threading.Thread(target=read,daemon=True).start()
    try:
        assert messages.get(timeout=30)=={'type':'ready','schemaVersion':1}
        check_modules(process)
    except BaseException:
        if process.poll()is None:process.terminate();process.wait(timeout=10)
        raise
    return process,messages

def send(process,job,input_path,target):
    process.stdin.write(json.dumps(dict(schemaVersion=1,jobId=job,input=str(input_path),output=str(target)))+'\n')
    process.stdin.flush()

process,messages=start()
try:
    send(process,'missing',output/'absent.png',output/'missing.json')
    assert messages.get(timeout=10)['type']=='failed'
    assert not (output/'missing.json').exists()
    process.stdin.write('malformed json\n');process.stdin.flush()
    assert messages.get(timeout=10)['type']=='failed'
    send(process,'source-protection',image,image)
    assert messages.get(timeout=10)['type']=='failed'
    assert digest(image)==original
    send(process,'cancel',image,(output/'cancel.json').resolve())
    time.sleep(.25);process.terminate();process.wait(timeout=10)
    assert not (output/'cancel.json').exists() and not (output/'cancel.tmp').exists()
finally:
    if process.poll() is None:process.terminate();process.wait(timeout=10)

process,messages=start()
try:
    target=(output/'retry.json').resolve()
    send(process,'retry',image,target)
    reply=messages.get(timeout=180)
    assert reply['type']=='completed' and reply['jobId']=='retry'
    result=json.loads(target.read_text(encoding='utf-8'))
    assert result['text'].strip()
    page=result['pages'][0]
    preview=target.with_suffix('.preview.png')
    header=preview.read_bytes()[:24]
    assert header[:8]==b'\x89PNG\r\n\x1a\n'
    assert struct.unpack('>II',header[16:24])==(page['width'],page['height'])
    assert page['coordinateSpace'] in ('source','rectified') and page['blocks']
    for block in page['blocks']:
        box=block['boundingBox']
        assert 0<=box['x']<page['width'] and 0<=box['y']<page['height']
        assert 0<box['width']<=page['width']-box['x']+1
        assert 0<box['height']<=page['height']-box['y']+1
    protected=(output/'protected.preview.png').resolve()
    protected.write_bytes(b'existing user data')
    send(process,'protected-preview',image,protected.with_name('protected.json'))
    assert messages.get(timeout=180)['type']=='failed'
    assert protected.read_bytes()==b'existing user data'
    assert not protected.with_name('protected.json').exists()
    before=digest(target)
    send(process,'existing',image,target)
    assert messages.get(timeout=10)['type']=='failed' and digest(target)==before
    if args.ensemble:
        # Tesseract is loaded lazily. Force an Indic recognition and verify
        # its entire DLL closure inside the running process, not only on disk.
        indic = Path('tests/fixtures/ocr/world/images/world-gu-document.png').resolve()
        result_path = (output / 'indic.json').resolve()
        send(process, 'indic', indic, result_path)
        reply = messages.get(timeout=180)
        assert reply['type'] == 'completed' and reply['jobId'] == 'indic'
        assert any('\u0a80' <= c <= '\u0aff' for c in json.loads(result_path.read_bytes())['text'])
        check_modules(process, indic=True)
    try:
        process.stdin.write('x'*262144+'\n');process.stdin.flush()
    except BrokenPipeError:pass
    assert messages.get(timeout=10)['type']=='failed'
    assert process.wait(timeout=10)!=0
finally:
    if process.poll() is None:process.terminate();process.wait(timeout=10)

isolated=output/'without-runtime';isolated.mkdir()
# LOCALAPPDATA and the CI checkout can reside on different drives.
shutil.copyfile(worker,isolated/'ocr-worker.exe')
probe=subprocess.run([str((isolated/'ocr-worker.exe').resolve()),'--serve','--models',str(models),'--provider','cpu'],
    input='',capture_output=True,text=True,encoding='utf-8',env=environment,timeout=30,creationflags=subprocess.CREATE_NO_WINDOW)
assert probe.returncode!=0 and '"type":"ready"' not in probe.stdout
assert digest(image)==original
report=dict(workerSha256=digest(worker),missingInput='failed without output',malformedRequest='failed; worker alive',
    sourceProtection='original input unchanged',cancel='terminated after 250ms; no final/partial file',
    restartRetry='completed',selectionFrame='PNG dimensions and all block bounds verified',
    existingPreview='rejected; existing bytes unchanged',existingOutput='rejected; output unchanged',oversizedRequest='rejected with bounded read',
    missingLocalDll='failed; no diagnostic/environment fallback',loadedRuntimeModules=loaded_modules,
    scope='Real worker protocol and loaded local DLL paths; not a GUI installation test')
args.report.parent.mkdir(parents=True,exist_ok=True)
args.report.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
print(json.dumps(report),flush=True)
