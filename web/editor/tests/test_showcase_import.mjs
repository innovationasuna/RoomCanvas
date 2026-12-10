import assert from 'node:assert/strict';
import test from 'node:test';
import {mountShowcaseImport} from '../showcase-import.mjs';

test('showcase consumes a standalone import once and accepts later placements only from its open case frame', async t => {
  class Element extends EventTarget {
    setAttribute() {}
    before() {}
    append(frame) {this.frame = frame;}
    remove() {this.removed = true;}
    showModal() {this.open = true;}
    close() {this.open = false; this.dispatchEvent(new Event('close'));}
  }
  const nodes = new Map(), window = new EventTarget();
  const document = {
    createElement: () => Object.assign(new Element(), {contentWindow: {}}),
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, new Element());
      return nodes.get(selector);
    },
  };
  const location = new URL('http://127.0.0.1:7920/web/editor/?showcase=1&room=office&run=toy&axis=Z&meters=1.2&time=night');
  let replaceCount = 0;
  window.history = {replaceState(state, title, url) {location.href = url.href; replaceCount++;}};
  const asset = {base: {lengths: {Z: 2}}, name: '玩偶'};
  let reads = 0;
  const fetch = async url => {
    assert.equal(url, '/viewforge/assets/toy');
    reads++;
    return {ok: true, json: async () => asset};
  };
  for (const [key, value] of Object.entries({document, window, location, fetch})) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => before ? Object.defineProperty(globalThis, key, before) : delete globalThis[key]);
  }
  const placed = [], messages = [];
  let busy = '';
  const options = {room: 'office', busy: () => busy, toast: msg => messages.push(msg), place: (...args) => placed.push(args)};
  const settle = () => new Promise(resolve => setImmediate(resolve));
  mountShowcaseImport(options);
  await settle();
  assert.equal(replaceCount, 1);
  assert.equal(location.search, '?showcase=1&room=office&time=night');
  assert.deepEqual(placed, [['toy', asset, .6]]);
  mountShowcaseImport(options); // refresh with the cleaned address
  await settle();
  assert.equal(reads, 1);

  const open = () => nodes.get('#add-object').onclick();
  const dialog = nodes.get('#showcase-dialog');
  const send = (data, source = dialog.frame.contentWindow, origin = location.origin) => {
    window.dispatchEvent(Object.assign(new Event('message'), {data, source, origin}));
  };
  busy = '请先确认当前摆放';
  open(); assert.equal(dialog.open, undefined); assert.deepEqual(messages, [busy]);
  busy = ''; open(); assert.ok(dialog.open);
  assert.match(dialog.frame.src.href, /showcase\/\?embedded=1&room=office#objects$/);
  const request = {type: 'showcase-import', room: 'office', run: 'toy', axis: 'Z', meters: 1.2};
  send(request, {}); send(request, dialog.frame.contentWindow, 'http://localhost:8000'); send({...request, room: 'elsewhere'});
  await settle();
  assert.ok(dialog.open); assert.equal(reads, 1);
  const first = dialog.frame;
  send({type: 'showcase-close'});
  assert.ok(first.removed); assert.equal(reads, 1);
  open(); send(request, first.contentWindow); assert.ok(dialog.open);
  send(request); send(request);
  await settle();
  assert.equal(placed.length, 2); assert.equal(reads, 2);
  open(); send(request); await settle();
  assert.equal(placed.length, 3);
});
