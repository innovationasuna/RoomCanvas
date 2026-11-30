// Browser regression for direct canvas dragging. Run against the local editor with Activity Classroom installed.
// node web/scripts/check_mouse_drag.mjs [--url http://127.0.0.1:7880/web/] [--playwright path] [--browser path]
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {parseArgs} from 'node:util';

const {values} = parseArgs({options: {
  url: {type: 'string', default: 'http://127.0.0.1:7880/web/'},
  playwright: {type: 'string'}, browser: {type: 'string'},
}});
const {chromium} = createRequire(import.meta.url)(values.playwright ? resolve(values.playwright) : 'playwright');
const browser = await chromium.launch({headless: true, ...(values.browser && {executablePath: values.browser})});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  await page.goto(new URL('editor/?room=activity-classroom', values.url).href);
  await page.waitForFunction(() => {
    if (window.roomEditorError) throw new Error(window.roomEditorError);
    return window.roomEditor?.ready;
  }, null, {timeout: 180000});

  const snapshot = () => page.evaluate(() => roomEditor.snapshot());
  const table = scene => scene.objects.find(o => o.id === 'Table2').screen;
  const original = await snapshot();
  for (const cancelDuringDrag of [false, true]) {
    const {x, y} = table(await snapshot());
    await page.mouse.click(x, y);
    const selected = await snapshot();
    assert.equal(selected.selected, 'Table2');
    assert.equal(selected.pending, null);

    const point = table(selected);
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 2, point.y);
    assert.equal((await snapshot()).pending, null, 'a slight movement must remain a click');
    await page.mouse.move(point.x + 42, point.y + 6, {steps: 6});
    const held = await snapshot();
    assert.equal(held.pending.id, 'Table2');
    assert.equal(held.pending.message, '松手后检查落点');
    assert.equal(held.pending.valid, false);
    assert(await page.locator('#drop-label').isHidden());
    const {Table2: desk, WaterBottle0: bottle} = held.pending.candidate;
    assert(Math.hypot(desk.x, desk.z) > .25);
    assert(Math.hypot(desk.x - bottle.x, desk.z - bottle.z) < 1e-6);
    assert.deepEqual(held.layout, original.layout, 'preview must stay uncommitted');

    if (cancelDuringDrag) {
      await page.keyboard.press('Escape');
      await page.mouse.move(point.x + 48, point.y);
      await page.mouse.up();
    } else {
      await page.mouse.up();
      await page.waitForFunction(() => {
        const pending = roomEditor.snapshot().pending;
        return pending?.id === 'Table2' && pending.message.includes('碰到');
      }, null, {timeout: 90000});
      assert.equal((await snapshot()).pending.valid, false);
      await page.keyboard.press('Escape');
    }
    const restored = await snapshot();
    assert.equal(restored.pending, null);
    assert.deepEqual(restored.layout, original.layout);
  }
  console.log('PASS canvas drag, carried object, release-time collision and cancellation');
} finally {
  await browser.close();
}
