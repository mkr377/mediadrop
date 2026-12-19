from pathlib import Path
import os, subprocess, zipfile, shutil, xml.etree.ElementTree as ET

ANDROID_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = ANDROID_ROOT.parent
WEB_DIR = REPO_ROOT / 'web'

SDK = Path(os.environ.get('ANDROID_SDK', r'D:\AndroidSdk'))
BT = sorted((SDK / 'build-tools').iterdir(), key=lambda p: [int(x) if x.isdigit() else 0 for x in p.name.split('.')])[-1]
PLATFORM = sorted((SDK / 'platforms').glob('android-*'), key=lambda p: int(p.name.split('-')[-1]))[-1] / 'android.jar'
JAVA_HOME = Path(os.environ.get('JAVA_HOME', r'D:\DevTools\jdk-17'))
JAVA = JAVA_HOME / 'bin'
KEYSTORE = Path(r'D:\Projects\douyinVideoDownloader\temp_douyin_proj\android-app\debug.keystore')

def run(args, **kw):
    r = subprocess.run([str(x) for x in args], cwd=ANDROID_ROOT, capture_output=True, **kw)
    if r.returncode:
        print(r.stdout.decode('utf-8', 'replace'))
        print(r.stderr.decode('utf-8', 'replace'))
        raise SystemExit(r.returncode)
    return r.stdout.decode('utf-8', 'replace')

def ensure_keystore():
    if KEYSTORE.exists():
        return KEYSTORE
    local_ks = ANDROID_ROOT / 'build/debug.keystore'
    local_ks.parent.mkdir(parents=True, exist_ok=True)
    if not local_ks.exists():
        run([
            JAVA / 'keytool.exe', '-genkey', '-v', '-keystore', local_ks,
            '-alias', 'androiddebugkey', '-keyalg', 'RSA', '-keysize', '2048',
            '-validity', '10000', '-storepass', 'android', '-keypass', 'android',
            '-dname', 'CN=MediaDrop,O=Local,C=CN'
        ])
    return local_ks

def pack():
    work = (ANDROID_ROOT / 'build/app').resolve()
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True, exist_ok=True)
    for d in ['gen', 'classes', 'dex', 'assets/web']:
        (work / d).mkdir(parents=True, exist_ok=True)

    # 同步共享 web/ 核心进内置 assets
    shutil.copytree(WEB_DIR, work / 'assets/web', dirs_exist_ok=True)

    run([BT / 'aapt2.exe', 'compile', '--dir', ANDROID_ROOT / 'res', '-o', work / 'res.zip'])
    run([
        BT / 'aapt2.exe', 'link', '-o', work / 'base.apk', '-I', PLATFORM,
        '--manifest', ANDROID_ROOT / 'res/AndroidManifest.xml', '-R', work / 'res.zip',
        '-A', work / 'assets',
        '--java', work / 'gen', '--min-sdk-version', '26', '--target-sdk-version', '34',
        '--auto-add-overlay'
    ])

    sources = list((ANDROID_ROOT / 'src').rglob('*.java')) + list((work / 'gen').rglob('*.java'))
    args = work / 'javac.args'
    args.write_text('\n'.join('"' + str(p).replace('\\', '/') + '"' for p in sources), encoding='utf-8')
    run([
        JAVA / 'javac.exe', '-encoding', 'UTF-8', '-source', '17', '-target', '17',
        '-cp', str(PLATFORM), '-d', work / 'classes', '@' + str(args)
    ])
    run([JAVA / 'jar.exe', 'cf', work / 'classes.jar', '-C', work / 'classes', '.'])
    run([
        JAVA / 'java.exe', '-cp', BT / 'lib/d8.jar', 'com.android.tools.r8.D8',
        '--lib', PLATFORM, '--min-api', '26', '--release', '--output', work / 'dex', work / 'classes.jar'
    ])

    with zipfile.ZipFile(work / 'base.apk') as src, zipfile.ZipFile(work / 'packed.apk', 'w') as dst:
        for i in src.infolist():
            dst.writestr(i, src.read(i.filename))
        for dex in sorted((work / 'dex').glob('classes*.dex')):
            dst.write(dex, dex.name, compress_type=zipfile.ZIP_DEFLATED)

    run([BT / 'zipalign.exe', '-f', '-p', '4', work / 'packed.apk', work / 'aligned.apk'])
    version = ET.parse(ANDROID_ROOT / 'res/AndroidManifest.xml').getroot().get('{http://schemas.android.com/apk/res/android}versionName')
    out = ANDROID_ROOT / f'dist/MediaDrop-{version}.apk'
    out.parent.mkdir(exist_ok=True)
    ks = ensure_keystore()
    run([
        JAVA / 'java.exe', '-jar', BT / 'lib/apksigner.jar', 'sign',
        '--ks', ks, '--ks-key-alias', 'androiddebugkey',
        '--ks-pass', 'pass:android', '--key-pass', 'pass:android',
        '--out', out, work / 'aligned.apk'
    ])
    verify = run([JAVA / 'java.exe', '-jar', BT / 'lib/apksigner.jar', 'verify', '--verbose', out])
    assert 'Verified using v2 scheme (APK Signature Scheme v2): true' in verify
    run([BT / 'zipalign.exe', '-c', '-p', '4', out])
    print(f'APK VERIFIED {out} bytes={out.stat().st_size}')

if __name__ == '__main__':
    pack()
