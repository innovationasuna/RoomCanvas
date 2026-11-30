import test from 'node:test';
import assert from 'node:assert/strict';
import {createGestureCamera, inputFrame, leftHandText} from '../gesture-camera.mjs';

// The bundled runtime's surface (gesture/src/embed/index.ts), recorded.
function fakeLib({starts = true} = {}) {
  const lib = {runtime: null,
    gesturePayload: (frame) => ({kind: 'pointer', operator: frame.operator}),
    observationPayload: (frame) => ({kind: 'observe', operator: frame.operator}),
    GestureRuntime: class {
      constructor(video, callbacks) {this.callbacks = callbacks; this.calls = []; lib.runtime = this;}
      async start() {this.calls.push('start'); if (!starts) this.callbacks.error('没有摄像头'); return starts;}
      interrupt(cancel, keepNumbers) {this.calls.push(['interrupt', cancel, keepNumbers]); this.callbacks.interrupted(cancel);}
      stop() {this.calls.push('stop'); this.callbacks.interrupted(true);}
    }};
  return lib;
}
function rig({canSwitch = true, starts = true} = {}) {
  const lib = fakeLib({starts}), calls = [], shown = {};
  let mode = 'view';
  const target = {previewId: 'current-preview', allowed: true};
  const input = {active: false, dual: false, input: (frame) => calls.push(['input', frame.kind]), reset: () => calls.push(['reset']), interrupt: () => calls.push(['interrupt'])};
  const port = {mode: () => mode, setMode: (next) => {mode = next; calls.push(['mode', next]);}, canSwitch: () => canSwitch, busy: () => false,
    confirmationTarget: () => target, confirm: () => calls.push(['confirm'])};
  const ui = {right: (text) => {shown.right = text;}, left: (text, progress) => {shown.left = text; shown.progress = progress;}, status: (text) => {shown.status = text;}, feedback: payload => {shown.feedback = payload;}};
  const camera = createGestureCamera({lib, video: {}, input, port, ui, clock: {now: () => 0}});
  return {lib, calls, shown, camera, target, input, get mode() {return mode;}};
}
const left = (phase, digit = null, progress = 0) => ({detected: phase !== 'missing', digit, progress, phase});
const frame = (extra = {}) => ({interrupted: false, ambiguous: false, observation: {interrupted: false}, modeSelection: null, leftDetection: left('missing'), rightHeld: false, ...extra});

test('独立编辑器与工作台共用双手输入', () => {
  const lib = fakeLib();
  assert.equal(inputFrame(lib, frame()).kind, 'pointer');
});

test('the left hand text follows the number recogniser', () => {
  assert.equal(leftHandText(left('confirming', 2, .5)), '左手 2 → 抬高 50%');
  assert.equal(leftHandText(left('selected', 3, 1)), '左手 3 → 缩放');
  assert.equal(leftHandText(left('selected', 4, 1)), '左手 4 → 转向');
  assert.equal(leftHandText(left('selected', 1, 1)), '左手 1 → 移动');
  assert.equal(leftHandText(left('blocked'), {rightHeld: true}), '先松开右手再选模式');
  assert.equal(leftHandText(left('blocked'), {busy: true}), '操作结束后可选模式');
});

test('frames reach the input; a left-hand number switches mode from an open hand', async () => {
  const r = rig();
  assert.equal(await r.camera.start(), true);
  assert.equal(r.camera.on, true);
  r.lib.runtime.callbacks.frame(frame({operator: {pinching: true}}));
  assert.deepEqual(r.calls, [['input', 'pointer']], '保留双手状态');
  assert.equal(r.shown.right, '右手捏合');
  r.calls.length = 0;
  r.lib.runtime.callbacks.frame(frame({modeSelection: 1, leftDetection: left('selected', 1, 1)}));
  assert.deepEqual(r.lib.runtime.calls.at(-1), ['interrupt', false, true], 'the number recogniser keeps its state');
  assert.deepEqual(r.calls, [['interrupt'], ['reset'], ['mode', 'move'], ['input', 'pointer']]);
  assert.equal(r.shown.left, '左手 1 → 移动');
});

test('no mode switch while the editor is busy with an operation', async () => {
  const r = rig({canSwitch: false});
  await r.camera.start();
  r.calls.length = 0;
  r.lib.runtime.callbacks.frame(frame({modeSelection: 3}));
  assert.equal(r.camera.requestMode('rotate'), false);
  assert.deepEqual(r.calls, [['input', 'pointer']]);
});

test('a camera that cannot start reports why and stays off', async () => {
  const r = rig({starts: false});
  assert.equal(await r.camera.start(), false);
  assert.equal(r.camera.on, false);
  assert.equal(r.shown.status, '没有摄像头');
});

test('turning the camera off ends the hand operation but not the preview', async () => {
  const r = rig();
  await r.camera.start();
  r.calls.length = 0;
  r.camera.stop();
  assert.equal(r.camera.on, false);
  assert.deepEqual(r.calls, [['reset']], 'reset, not the editor\'s cancel');
});

test('panel feedback follows live frames and clears on interrupted tracking and shutdown', async () => {
  const r = rig(); await r.camera.start();
  r.input.active = true;
  const sample = frame({operator: {pinching: true}});
  r.lib.runtime.callbacks.frame(sample);
  assert.equal(r.shown.feedback.frame, sample);
  assert.equal(r.shown.feedback.active, true);
  assert.equal(r.shown.feedback.target, r.target);
  r.lib.runtime.callbacks.interrupted(false);
  assert.equal(r.shown.feedback.lifecycle, 'paused');
  assert.equal(r.shown.feedback.frame, null);
  r.camera.stop();
  assert.equal(r.shown.feedback.lifecycle, 'off');
});

test('竖拇指只确认当前允许放置的预览，抓取或双手缩放时不确认', async () => {
  const r = rig(); await r.camera.start(); r.calls.length = 0;
  assert.deepEqual(r.lib.runtime.callbacks.confirmationTarget(), r.target);
  const send = id => r.lib.runtime.callbacks.frame(frame({placementConfirmation: id}));
  send('old-preview');
  r.target.allowed = false; send('current-preview');
  r.target.allowed = true; r.input.active = true; send('current-preview');
  r.input.active = false; r.input.dual = true; send('current-preview');
  assert.equal(r.calls.some(call => call[0] === 'confirm'), false);
  r.input.dual = false; send('current-preview');
  assert.deepEqual(r.calls.slice(-2), [['input', 'pointer'], ['confirm']], '先处理释放帧，再确认放置');
});

test('内置摄像头将原始帧留给本页骨架绘制，中断与关闭清除叠层及确认进度', async () => {
  const lib = fakeLib(), drawn = [], cleared = [], feedback = [];
  const canvas = {width: 1280, height: 720, getContext: () => ({clearRect: (...args) => cleared.push(args)})};
  const video = {}, tracking = {hands: []}, input = {input() {}, interrupt() {}, reset() {}};
  lib.drawHandFeedback = (...args) => drawn.push(args);
  lib.thumbFeedback = state => `确认 ${state.progress}`;
  const camera = createGestureCamera({lib, video, canvas, input,
    port: {canSwitch: () => true, busy: () => false, confirmationTarget: () => ({allowed: false, previewId: null})},
    ui: {right() {}, left() {}, status() {}, confirm: (...args) => feedback.push(args)}});
  await camera.start();
  const sample = frame({rightConfirmation: {phase: 'confirming', progress: .5}});
  lib.runtime.callbacks.frame(sample, 123, tracking);
  assert.deepEqual(drawn, [[canvas, tracking, sample, video, undefined]]);
  assert.deepEqual(feedback.at(-1), ['确认 0.5', .5]);
  lib.runtime.callbacks.interrupted(false);
  assert.deepEqual(cleared.at(-1), [0, 0, 1280, 720]);
  assert.equal(feedback.at(-1)[1], 0);
  camera.stop();
  assert.equal(cleared.length, 2);
  assert.equal(camera.on, false);
});

test('拇指向下仅取消匹配且可操作的预览，拖动和缩放期间忽略', async () => {
  const r = rig(); await r.camera.start();
  // 使用单独入口验证取消不会触发确认。
  let cancels = 0;
  const lib = fakeLib();
  const camera = createGestureCamera({lib, video: {}, input: r.input,
    port: {mode: () => 'move', busy: () => false, confirmationTarget: () => r.target, cancel: () => cancels++, confirm: () => assert.fail('不能确认')},
    ui: {status() {}}});
  await camera.start();
  const send = id => lib.runtime.callbacks.frame(frame({placementCancellation: id}));
  send('old-preview');
  r.target.allowed = false; send('current-preview');
  r.target.allowed = true; r.input.active = true; send('current-preview');
  r.input.active = false; r.input.dual = true; send('current-preview');
  assert.equal(cancels, 0);
  r.input.dual = false; send('current-preview');
  assert.equal(cancels, 1);
});

test('an older start result cannot overwrite a restarted camera status', async () => {
  const r = rig();
  await r.camera.start();
  const pending = [];
  r.lib.runtime.start = () => new Promise(resolve => pending.push(resolve));
  const first = r.camera.start();
  const second = r.camera.start();
  pending[1](true);
  assert.equal(await second, true);
  pending[0](false);
  assert.equal(await first, false);
  assert.equal(r.camera.on, true);
  assert.equal(r.shown.feedback.lifecycle, 'tracking');
});
