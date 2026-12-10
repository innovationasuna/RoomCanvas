"""Exercise a packaged Showcase connection manager via Edge or Chromium."""
import argparse
from contextlib import contextmanager
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from test_real_link import frontend


@contextmanager
def running(exe, state):
    # Both launches use the same temporary profile store, independent of the user's.
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith('PYTHON')}
    env.update(LOCALAPPDATA=str(state), XDG_STATE_HOME=str(state))
    with subprocess.Popen([str(exe), '--port', '0', '--no-browser'], cwd=state, env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as proc:
        try:
            line = proc.stdout.readline()
            address = re.search(rb'http://127\.0\.0\.1:\d+', line)
            if not address:
                raise RuntimeError('Showcase did not announce its loopback address.')
            yield address[0].decode()
        finally:
            proc.terminate()


def open_real(page, address):
    page.goto(address)
    page.get_by_role('link', name='真实重建').click()
    expect(page.locator('#real-submit')).to_be_enabled()


def capture(page, directory, name):
    if directory:
        directory.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=directory/(name + '.png'), full_page=True)


def check_gateway(page, address, args):
    # The remote frontend and tunnel belong to this connection, including on test failure.
    open_real(page, address)
    page.locator('#real-history').select_option('')
    page.get_by_label('配置名称').fill('SSH 网关验收')
    page.get_by_label('服务位置').select_option('gateway')
    page.get_by_label('SSH 主机').fill(args.ssh)
    page.get_by_label('服务器项目目录').fill(args.project)
    page.get_by_label('网关端口').fill(str(args.gateway_port))
    try:
        page.get_by_role('button', name='首次部署', exact=True).click()
        page.locator('#real-submit').click()
        expect(page.locator('#real-checks')).to_be_visible(timeout=90_000)
        capture(page, args.screenshots, 'server-checks')
        page.locator('#real-enter').click()
        expect(page.locator('#reconstruct-room')).to_be_visible(timeout=90_000)
        expect(page.locator('#room-count')).to_be_visible(timeout=90_000)
        capture(page, args.screenshots, 'server-frontend')
        page.go_back()
        expect(page.locator('#real-active')).to_contain_text('SSH 网关验收')
        page.locator('#real-disconnect').click()
        expect(page.locator('#real-active')).to_have_text('未连接')
    finally:
        # Also release the test's SSH session when an assertion or navigation fails.
        response = page.request.post(address+'/showcase/real/disconnect', data={}, headers={'Origin': address})
        if not response.ok:
            raise RuntimeError('Failed to disconnect the test session.')


def verify(page, args, tmp):
    with frontend() as (port, replies, requests):
        # Exercise the real EXE's HTTP validation through a controllable loopback frontend.
        replies['/web/'] = (200, 'text/html', b'<link rel="icon" href="data:,"><button id="reconstruct-room">'
                            b'RoomCanvas</button><script type="module" src="./home.mjs"></script>')
        replies['/web/home.mjs'] = (200, 'text/javascript', b'')
        with running(args.exe, tmp) as address:
            open_real(page, address)
            expect(page.get_by_label('网关端口')).to_have_value('7870')
            page.get_by_label('服务位置').select_option('ssh')
            expect(page.get_by_label('网页服务端口')).to_have_value('7880')
            page.get_by_label('服务位置').select_option('local')
            page.get_by_label('配置名称').fill('本机验收')
            page.get_by_label('网页服务端口').fill(str(port))
            page.locator('#real-save').click()
            expect(page.locator('#real-history')).to_have_value('本机验收')
            page.get_by_label('配置名称').fill('工作站')
            page.locator('#real-save').click()
            expect(page.locator('#real-history')).to_have_value('工作站')
            page.get_by_role('button', name='首次部署', exact=True).click()
            page.locator('#real-submit').click()
            expect(page.locator('#real-steps [data-status="ready"]')).to_be_visible()
            expect(page.locator('#real-steps details[open]')).to_have_count(0)
            page.locator('#real-enter').click()
            expect(page.locator('#reconstruct-room')).to_be_visible()
            assert page.url == f'http://127.0.0.1:{port}/web/'
            page.go_back()
            expect(page.locator('#real-active')).to_contain_text('工作站')
            page.locator('#real-disconnect').click()
            expect(page.locator('#real-active')).to_have_text('未连接')

        # Previously saved settings survive a process restart. Revoke access to prove
        # the next click checks today's service credentials before opening the real app.
        catalog = '/viewforge/assets/catalog'
        healthy = replies[catalog]
        replies[catalog] = (403, 'application/json', {})
        with running(args.exe, tmp) as address:
            open_real(page, address)
            expect(page.locator('#real-history')).to_have_value('工作站')
            expect(page.get_by_label('网页服务端口')).to_have_value(str(port))
            before = requests.count(catalog)
            page.locator('#real-submit').click()
            expect(page.locator('#real-message')).to_contain_text('认证失败')
            assert requests.count(catalog) > before and page.url.endswith('#real')
            page.get_by_role('button', name='首次部署', exact=True).click()
            page.locator('#real-submit').click()
            expect(page.locator('#real-steps [data-status="action"][open] pre')).to_be_visible()
            capture(page, args.screenshots, 'repair')
            replies[catalog] = healthy
            page.locator('#real-submit').click()
            expect(page.locator('#real-steps [data-status="ready"]')).to_be_visible()
            page.locator('#real-enter').click()
            expect(page.locator('#reconstruct-room')).to_be_visible()
            page.go_back()
            expect(page.locator('#real-active')).to_contain_text('工作站')
            page.once('dialog', lambda dialog: dialog.accept())
            page.locator('#real-delete').click()
            expect(page.locator('#real-history option')).to_have_count(1)
            expect(page.locator('#real-active')).to_have_text('未连接')
            page.get_by_role('link', name='体验模拟重建').click()
            expect(page.get_by_role('heading', name='选择重建案例')).to_be_visible()
            if args.ssh:
                check_gateway(page, address, args)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('exe', type=Path)
    parser.add_argument('--browser', type=Path, required=True)
    parser.add_argument('--screenshots', type=Path)
    parser.add_argument('--ssh', help='also check an authorized SSH host with a running gateway')
    parser.add_argument('--project', help='absolute remote RoomCanvas checkout for --ssh')
    parser.add_argument('--gateway-port', type=int, default=7870)
    args = parser.parse_args()
    if bool(args.ssh) != bool(args.project):
        parser.error('supply --ssh and --project together')
    args.exe = args.exe.resolve(strict=True)
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(args.browser.resolve(strict=True)),
                                     args=['--disable-background-networking'])
        try:
            page = browser.new_page()
            page.set_default_timeout(90_000)
            errors = []
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            def loopback(route):
                url = urlsplit(route.request.url)
                if url.scheme in ('http', 'https') and url.hostname != '127.0.0.1':
                    errors.append('Non-loopback request: ' + str(url.hostname))
                    route.abort()
                else:
                    route.continue_()
            page.route('**/*', loopback)
            verify(page, args, Path(tmp))
            assert not errors, errors
        finally:
            browser.close()
    print('Packaged connection UI passed (including process restart and rejected reauthentication).')


if __name__ == '__main__':
    main()
