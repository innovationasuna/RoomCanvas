import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {GestureRuntime} from '../../src/integration/runtime';
import {hand} from '../fixtures/hands';
import type {TrackingFrame} from '../../src/shared/types';

const host = vi.hoisted(() => ({result: undefined as undefined | ((frame: TrackingFrame) => void)}));
vi.mock('../../src/tracking/tracker', () => ({Tracker: class {
  set onFrame(fn: (frame: TrackingFrame) => void) {host.result = fn;}
  async start() {} stop() {} detect() {}
}}));
vi.mock('../../src/camera/camera', () => ({CameraSource: class {async start() {return true;} stop() {}}}));
let now: number, tick: FrameRequestCallback;
beforeEach(() => {
  now = 100;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia: vi.fn()}});
  vi.stubGlobal('document', {hidden: false});
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {tick = fn; return 1;});
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals();});
async function setup() {
  const frame = vi.fn(), interrupted = vi.fn();
  const runtime = new GestureRuntime({videoWidth: 640, videoHeight: 480, currentTime: 1} as HTMLVideoElement, {
    frame, interrupted, canSwitch: () => true, confirmationTarget: () => ({previewId: null, allowed: false}),
    error(message) {throw new Error(message);},
  });
  await runtime.start(); interrupted.mockClear();
  return {frame, interrupted};
}
const result = (timestamp: number) => host.result!({timestamp, hands: [], inferenceMs: 10});
const advance = (time: number) => {now = time; tick(now);};

it('短暂主线程停顿后丢弃旧结果，等待新鲜结果再继续', async () => {
  const h = await setup(); result(100);
  advance(420); result(100);
  expect(h.interrupted).not.toHaveBeenCalled();
  expect(h.frame).toHaveBeenCalledTimes(1);
  now = 450; result(440);
  expect(h.frame).toHaveBeenCalledTimes(2);
  expect(h.interrupted).not.toHaveBeenCalled();
});

it('旧结果先于动画回调到达也允许短暂停顿恢复', async () => {
  const h = await setup(); result(100);
  now = 420; result(100);
  expect(h.interrupted).not.toHaveBeenCalled();
  now = 450; result(440);
  expect(h.frame).toHaveBeenCalledTimes(2);
});

it('正常刷新但识别迟迟没有结果仍按原时限冻结', async () => {
  const h = await setup(); result(100);
  for (let t = 150; t <= 350; t += 50) advance(t);
  expect(h.interrupted).toHaveBeenCalledTimes(1);
});

it('恢复窗口内仍没有新结果则冻结，旧帧不能延长等待', async () => {
  const h = await setup(); result(100);
  advance(420);
  now = 580; result(100);
  advance(621);
  expect(h.interrupted).toHaveBeenCalledTimes(1);
  advance(650);
  expect(h.interrupted).toHaveBeenCalledTimes(1);
});

it('超过一秒的长停顿直接冻结', async () => {
  const h = await setup(); result(100);
  advance(1201);
  expect(h.interrupted).toHaveBeenCalledTimes(1);
});

it('切到后台即使处于恢复窗口也冻结', async () => {
  const h = await setup(); result(100);
  advance(420); Object.assign(document, {hidden: true});
  now = 430; result(425);
  expect(h.interrupted).toHaveBeenCalledTimes(1);
});

it('首次捏合后的页面停顿可恢复原抓取，真实丢手仍会中断', async () => {
  const h = await setup();
  const send = (time: number, hands = [hand('Right', true)]) => {
    now = time; host.result!({timestamp: time, hands, inferenceMs: 10});
  };
  send(100, [hand()]); send(120); send(230);
  expect(h.frame.mock.calls.at(-1)![0].operator.started).toBe(true);
  advance(550);
  send(580);
  expect(h.interrupted).not.toHaveBeenCalled();
  expect(h.frame.mock.calls.at(-1)![0].operator.pinching).toBe(true);
  expect(h.frame.mock.calls.at(-1)![0].operator.started).toBe(false);
  send(600, []); send(700, []); send(810, []);
  expect(h.frame.mock.calls.at(-1)![0].interrupted).toBe(true);
  send(830);
  expect(h.frame.mock.calls.at(-1)![0].operator.pinching).toBe(false);
});

it('恢复帧的手已经张开时正常结束捏合', async () => {
  const h = await setup();
  for (const [time, pinch] of [[100, false], [120, true], [230, true]] as const) {
    now = time; host.result!({timestamp: time, hands: [hand('Right', pinch)], inferenceMs: 10});
  }
  advance(550);
  for (const time of [580, 630]) {
    now = time; host.result!({timestamp: time, hands: [hand()], inferenceMs: 10});
  }
  expect(h.frame.mock.calls.at(-1)![0].operator.ended).toBe(true);
});
