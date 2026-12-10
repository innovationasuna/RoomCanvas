"""Exercise the installed executable and real WebGL flows with only loopback HTTP allowed."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


def check_object_playback(page, capture):
    play = page.locator('#play')
    replay = page.locator('#replay-formation')
    speed = page.locator('#speed')
    result = page.locator('#result')
    canvas = page.locator('.preview canvas')
    calibration = page.locator('#calibration')
    length = calibration.locator('input[name=meters]')
    requested_models = []

    def record_model(request):
        if urlsplit(request.url).path.endswith('/result.glb'):
            requested_models.append(request.url)

    page.on('request', record_model)
    try:
        # Warm the viewer through its normal result shortcut. Keep an edited length
        # through both kinds of replay, including the return to this same canvas.
        result.click()
        page.get_by_text('模型实测轴', exact=False).wait_for()
        expect(replay).to_be_visible()
        canvas_handle = canvas.element_handle()
        length.fill('0.20')

        speed.select_option('4')
        play.click()
        expect(page.locator('.steps button').first).to_have_attribute('aria-current', 'step')
        expect(canvas).to_be_hidden()
        expect(calibration).to_be_visible(timeout=90_000)
        expect(play).to_contain_text('重新播放')
        expect(replay).to_be_visible()

        speed.select_option('1')
        replay.click()
        expect(calibration).to_be_hidden()
        play.evaluate('(el) => new Promise(done => setTimeout(() => {el.click(); done()}, 1150))')
        expect(play).to_have_attribute('aria-pressed', 'false')
        points = canvas.screenshot()
        capture('object-particles')
        # Wait longer than the entire formation at 4× while paused. Changing the
        # rate must neither resume it nor prematurely reveal the calibration.
        speed.select_option('4')
        page.wait_for_timeout(2300)
        expect(calibration).to_be_hidden()
        expect(replay).to_be_hidden()
        expect(play).to_have_attribute('aria-pressed', 'false')
        speed.select_option('1')
        play.evaluate('''el => new Promise(done => {
            el.click();
            setTimeout(() => {el.click(); done()}, 3100);
        })''')
        expect(play).to_have_attribute('aria-pressed', 'false')
        assert points != canvas.screenshot(), 'resumed reconstruction did not change the model'
        capture('object-wire-and-texture')
        speed.select_option('4')
        play.click()
        expect(play).to_have_attribute('aria-pressed', 'false', timeout=15_000)
        expect(replay).to_be_visible()

        # Replay once more and interrupt it with the result shortcut.
        replay.click()
        expect(play).to_have_attribute('aria-pressed', 'true')
        result.click()
        expect(calibration).to_be_visible()
        expect(length).to_have_value('0.20')
        expect(calibration.locator('button')).to_be_enabled()
        assert canvas.evaluate('(el, original) => el === original', canvas_handle)
        assert len(requested_models) == 1, requested_models
        capture('object-replay-result')
    finally:
        page.remove_listener('request', record_model)


def verify(browser, url, shots, *, editor_only=False, gestures=False, standalone=False):
    external, errors = [], []
    context = browser.new_context(viewport={'width': 1180, 'height': 800}, device_scale_factor=1)
    def gate(route):
        target = urlsplit(route.request.url)
        if target.scheme in ('http', 'https') and target.netloc != urlsplit(url).netloc:
            external.append(target.netloc)
            route.abort()
        else:
            route.continue_()
    context.route('**/*', gate)
    if gestures:
        context.grant_permissions(['camera'], origin=url.rstrip('/'))
    page = context.new_page()
    page.set_default_timeout(120_000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    def until(expression, seconds=180):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if errors:
                raise AssertionError(errors)
            if page.evaluate(expression):
                return
            page.wait_for_timeout(650)
        raise AssertionError(f'Timed out at {page.url}: {expression}; {page.locator("body").inner_text()[-300:]}')
    def capture(label):
        print(label, flush=True)
        if shots:
            shots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(shots/(label+'.png')), timeout=90_000)
    try:
        page.goto(url, wait_until='domcontentloaded')
        page.locator('.hero').wait_for()
        capture('welcome')
        page.get_by_role('link', name='真实重建').click()
        page.get_by_role('heading', name='真实重建').wait_for()
        page.get_by_role('link', name='体验模拟重建').click()
        if standalone:
            page.locator('a[href^="#object/"]').first.click()
            check_object_playback(page, capture)
            page.locator('select[name=axis]').select_option('Z')
            page.locator('input[name=meters]').fill('0.20')
            page.locator('#calibration button').click()
            until('window.roomEditor?.ready && !!document.querySelector(".rc-imported-card")', 240)
            assert 'meters=' not in page.url and 'run=' not in page.url
            pending_id = page.evaluate('window.roomEditor.snapshot().pending?.id')
            assert pending_id and pending_id.startswith('added-')
            page.keyboard.press('Enter')
            until('!window.roomEditor.snapshot().pending', 60)
            obj = page.evaluate('id => window.roomEditor.snapshot().objects.find(o => o.id === id)', pending_id)
            assert obj and obj['visible'], obj
            height = obj['bounds']['max'][1] - obj['bounds']['min'][1]
            assert abs(height - 0.20) < 0.005, height
            assert not external and not errors, (external, errors)
            capture('standalone-import')
            print(json.dumps(dict(placed_height_m=height, external_requests=external, page_errors=errors)), flush=True)
            return
        page.locator('a[href^="#room/"]').first.click()
        if editor_only:
            page.get_by_role('link', name='直接进入布置').click()
        else:
            assert page.locator('.photos img').count()
            page.get_by_role('link', name='开始模拟重建').click()
            until('window.view?.scaffoldReady && window.view?.pointCount > 0')
            page.locator('#speed').select_option('4')
            page.evaluate('window.player.seek(4, {pause:true})')
            capture('room-scan')
            page.evaluate('window.player.seek(window.player.duration, {pause:true})')
            until("window.view?.current && window.view.current.split(':')[0] === window.view.state.model", 240)
            capture('room-result')
            page.locator('#showcase-editor').click()
        until('window.roomEditor?.ready || window.roomEditorError', 240)
        assert not page.evaluate('window.roomEditorError || null'), page.evaluate('window.roomEditorError')
        capture('editor')
        n = page.locator('[data-object]').count()
        assert n > 0
        page.locator('#light').click()
        page.locator('label.rc-time-choice', has=page.locator('input[value=afternoon]')).click()
        until("document.querySelector('#lighting-time').value === 'afternoon'")
        page.locator('#close-environment').click()
        if gestures:
            page.locator('#gesture-toggle').click()
            page.locator('#stop-gestures').click()
            until("document.querySelector('#gesture-toggle').dataset.cameraActive === 'true'", 45)
            page.locator('#stop-gestures').click()
            page.locator('#gesture-toggle').click()
            print('local gesture tracker initialized with synthetic video', flush=True)
        if not editor_only:
            # The same populated editor document must survive object playback and import.
            page.evaluate("window.__showcaseDocument = document")
            page.locator('#showcase-object').click()
            studio = page.frame_locator('#showcase-dialog iframe')
            studio.locator('a[href^="#object/"]').first.click()
            studio.locator('.media-strip .shot').last.click()
            studio.locator('.steps button').nth(1).click()
            studio.locator('.mask-slider').wait_for()
            studio.locator('.steps button').nth(2).click()
            assert studio.locator('.media img').first.evaluate('async el => {await el.decode();return el.naturalWidth>0}')
            capture('depth')
            studio.locator('#result').click()
            studio.locator('.preview canvas').wait_for()
            studio.get_by_text('模型实测轴', exact=False).wait_for()
            studio.locator('input[name=meters]').fill('0.2')
            studio.locator('#speed').select_option('4')
            studio.locator('#replay-formation').click()
            expect(studio.locator('#calibration')).to_be_hidden()
            expect(studio.locator('#calibration')).to_be_visible(timeout=30_000)
            expect(studio.locator('input[name=meters]')).to_have_value('0.2')
            capture('calibration')
            studio.locator('#calibration button').click()
            until('window.roomEditor?.ready && !!document.querySelector(".rc-imported-card")', 240)
            assert page.evaluate('document === window.__showcaseDocument')
            assert page.locator('[data-object]').count() == n+1
            current = page.evaluate('window.roomEditor.snapshot().pending')
            assert current and current['id'].startswith('added-'), current
            page.keyboard.press('Enter')
            until('!window.roomEditor.snapshot().pending', 60)
            capture('placed')
        page.locator('button[data-mode=preview]').click()
        page.locator('button[data-mode=walk]').click()
        until("window.roomEditor.snapshot().mode === 'walk'")
        page.keyboard.press('Escape')
        assert not external, external
        assert not errors, errors
        print(json.dumps(dict(room_objects=n, external_requests=external, page_errors=errors)), flush=True)
    finally:
        context.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('exe', type=Path)
    p.add_argument('--browser', type=Path, required=True)
    p.add_argument('--screenshots', type=Path)
    p.add_argument('--editor-only', action='store_true')
    p.add_argument('--standalone', action='store_true', help='start at the object and import into a new room')
    p.add_argument('--gestures', action='store_true', help='test the local tracker with synthetic camera frames')
    args = p.parse_args()
    exe = args.exe.resolve()
    with tempfile.TemporaryDirectory() as cwd:
        env = {k:v for k,v in os.environ.items() if not k.startswith('PYTHON')}
        if os.name == 'nt':
            env['PATH'] = str(Path(os.environ['SystemRoot'])/'System32')
        with subprocess.Popen([str(exe),'--no-browser','--port','0'], cwd=cwd, env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as proc:
            try:
                line = proc.stdout.readline()
                match = re.search(rb'http://127\.0\.0\.1:(\d+)/', line)
                if not match:
                    raise RuntimeError(line)
                url = match.group().decode()
                duplicate = subprocess.run([str(exe),'--no-browser','--port',match[1].decode()],
                                           cwd=cwd, env=env, capture_output=True, timeout=30)
                assert duplicate.returncode == 0 and url.encode() in duplicate.stdout
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=str(args.browser), args=[
                        '--enable-unsafe-swiftshader','--disable-background-networking',
                        '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
                        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
                    try:
                        verify(browser, url, args.screenshots, editor_only=args.editor_only,
                               gestures=args.gestures, standalone=args.standalone)
                    finally:
                        browser.close()
            finally:
                proc.terminate()


if __name__ == '__main__':
    main()
