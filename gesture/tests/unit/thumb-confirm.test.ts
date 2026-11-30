import { describe, expect, it } from 'vitest';
import { isRightThumbsUp, ThumbConfirmSelector, THUMB_CONFIRM } from '../../src/gestures/thumb-confirm';
import { GestureEngine } from '../../src/gestures/engine';
import { features } from '../../src/gestures/features';
import { CONFIG } from '../../src/shared/config';
import { thumbFeedback } from '../../src/ui/hand-feedback';
import type { Hand } from '../../src/shared/types';
import { hand, fist } from '../fixtures/hands';

function thumbsUp(): Hand {
  const h = hand();
  for (const mcp of [5, 9, 13, 17]) {
    const base = h.landmarks[mcp];
    h.landmarks[mcp + 1] = { ...base, y: base.y - .04, z: -.02 };
    h.landmarks[mcp + 2] = { ...base, y: base.y + .04, z: -.02 };
    h.landmarks[mcp + 3] = { ...base, y: base.y + .10, z: -.02 };
  }
  h.landmarks[2] = { x: .35, y: .59, z: 0 };
  h.landmarks[3] = { x: .34, y: .46, z: 0 };
  h.landmarks[4] = { x: .33, y: .34, z: 0 };
  h.world = h.landmarks.map(p => ({ ...p }));
  return h;
}
const frame = (timestamp: number, hands: Hand[] = [thumbsUp()]) => ({ timestamp, hands, inferenceMs: 8 });
const process = (s: ThumbConfirmSelector, t: number, hands?: Hand[], target: string | null = 'chair-1', allowed = true) =>
  s.process(frame(t, hands), 4 / 3, target, allowed);
function hold(s: ThumbConfirmSelector, from = 0, target: string | null = 'chair-1', allowed = true) {
  const events = [];
  for (let t = from; t <= from + THUMB_CONFIRM.holdMs; t += 100) {
    const result = process(s, t, undefined, target, allowed);
    if (result) events.push(result);
  }
  return events;
}
describe('右手竖拇指手型', () => {
  it('识别拇指朝上、四指自然收拢，允许侧掌、镜像、尺度和小幅倾斜', () => {
    expect(isRightThumbsUp(thumbsUp())).toBe(true);
    for (const scale of [.5, 1, 1.4]) for (const mirror of [-1, 1]) for (const angle of [-.3, 0, .3]) {
      const h = thumbsUp();
      h.landmarks = h.landmarks.map(p => {
        const x = (p.x - .5) * 4 / 3 * mirror, y = p.y - .6;
        return { x: .5 + scale * (x * Math.cos(angle) - y * Math.sin(angle)) * 3 / 4,
          y: .6 + scale * (x * Math.sin(angle) + y * Math.cos(angle)), z: p.z * scale };
      });
      // 侧掌的 world normal 不朝镜头；竖拇指不使用掌面朝向门槛。
      h.world = h.world.map(p => ({ x: 0, y: p.y, z: p.x }));
      expect(isRightThumbsUp(h)).toBe(true);
    }
  });
  it('左手、张掌、握拳、捏合和任何其他伸出的手指不确认', () => {
    expect(isRightThumbsUp({ ...thumbsUp(), side: 'Left' })).toBe(false);
    for (const h of [hand(), fist('Right'), hand('Right', true)]) expect(isRightThumbsUp(h)).toBe(false);
    for (const mcp of [5, 9, 13, 17]) {
      const h = thumbsUp(), open = hand();
      for (const i of [mcp + 1, mcp + 2, mcp + 3]) h.landmarks[i] = open.landmarks[i];
      expect(isRightThumbsUp(h)).toBe(false);
    }
  });
  it('拇指横向、朝下、弯折或贴住食指不确认', () => {
    for (const angle of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const h = thumbsUp();
      h.landmarks = h.landmarks.map(p => ({ x: .5 + (p.x - .5) * Math.cos(angle) - (p.y - .6) * Math.sin(angle),
        y: .6 + (p.x - .5) * Math.sin(angle) + (p.y - .6) * Math.cos(angle), z: p.z }));
      expect(isRightThumbsUp(h)).toBe(false);
    }
    const bent = thumbsUp(); bent.landmarks[4] = { x: .43, y: .48, z: 0 };
    expect(isRightThumbsUp(bent)).toBe(false);
    const pinch = thumbsUp(); pinch.landmarks[4] = { ...pinch.landmarks[8] };
    expect(isRightThumbsUp(pinch)).toBe(false);
  });
  it('拒绝低置信度、残缺、非有限和退化坐标', () => {
    expect(isRightThumbsUp({ ...thumbsUp(), score: .7 })).toBe(false);
    const short = thumbsUp(); short.landmarks.pop(); expect(isRightThumbsUp(short)).toBe(false);
    const invalid = thumbsUp(); invalid.landmarks[3].x = NaN; expect(isRightThumbsUp(invalid)).toBe(false);
    const degenerate = thumbsUp(); degenerate.landmarks.fill({ x: .5, y: .5, z: 0 });
    expect(isRightThumbsUp(degenerate)).toBe(false);
    const finger = thumbsUp(); finger.landmarks[7] = { ...finger.landmarks[6] };
    expect(isRightThumbsUp(finger)).toBe(false);
    expect(isRightThumbsUp(thumbsUp(), 0)).toBe(false);
  });
});

describe('确认计时与当前预览', () => {
  it('直接累计1 秒，每次持续手势只发送一次', () => {
    const s = new ThumbConfirmSelector();
    process(s, 0, undefined, null);
    expect(hold(s, 100)).toEqual(['chair-1']);
    expect(hold(s, 1200)).toEqual([]);
    expect(hold(s, 2300, 'chair-2')).toEqual([]);
  });
  it('漏识一帧、确认目标暂不可用及丢手均不能重复确认，稳定放下 150ms 才能重试', () => {
    const s = new ThumbConfirmSelector();
    expect(hold(s)).toEqual(['chair-1']);
    process(s, 1050, [hand()]);
    expect(hold(s, 1100)).toEqual([]);
    process(s, 2150, undefined, 'chair-1', false);
    process(s, 2200, [], null);
    expect(hold(s, 2600)).toEqual([]);
    process(s, 3650, [hand()]);
    process(s, 3750, [hand()]);
    process(s, 3800, [hand()]);
    expect(hold(s, 3900)).toEqual(['chair-1']);
  });
  it('缺失等速回退，反向双倍回退，归零后累计取消', () => {
    const s = new ThumbConfirmSelector();
    for (let t = 0; t <= 600; t += 100) process(s, t);
    process(s, 700, []);
    expect(s.state.progress).toBe(.5);
    const down = thumbsUp();
    down.landmarks = down.landmarks.map(p => ({...p, y: 1 - p.y}));
    process(s, 800, [down]);
    expect(s.state.progress).toBe(.3);
    for (let t = 900; t <= 1900; t += 100) expect(process(s, t, [down])).toBeNull();
    expect(process(s, 1950, [down])).toBe('chair-1');
    expect(s.state.action).toBe('cancel');
  });
  it('捏合转竖拇指先释放，再开始确认，左手环绕不受影响', () => {
    const s = new ThumbConfirmSelector(), engine = new GestureEngine(); engine.reset();
    const events = [], releases = [];
    for (let t = 0; t <= 2700; t += 50) {
      const right = t < 200 ? hand() : t < 500 ? hand('Right', true) : thumbsUp();
      const left = hand('Left', t >= 200, .8), f = frame(t, [right, left]);
      const g = engine.process(f, 4 / 3);
      if (g.operator?.ended) releases.push(t);
      const allowed = !!g.operator && !g.operator.pinching && !g.operator.releasing &&
        features(right).pinchRatio >= CONFIG.pinchExit;
      const event = s.process(f, 4 / 3, 'chair-1', allowed);
      if (event) events.push({ t, event, leftPinching: g.helper?.pinching });
    }
    expect(releases).toEqual([550]);
    expect(events).toEqual([{ t: 1600, event: 'chair-1', leftPinching: true }]);
  });
  it('确认反馈区分等待、重新摆手、进度与已发送，不能把发送说成放置成功', () => {
    expect(thumbFeedback({ phase: 'confirming', progress: .6 })).toContain('60%');
    expect(thumbFeedback({ phase: 'sent', progress: 1 })).toContain('结果见房间提示');
    expect(thumbFeedback({ phase: 'neutral', progress: 0 })).toContain('向上确认');
    expect(thumbFeedback({ phase: 'waiting', progress: 0 })).toContain('预览');
  });
});

describe('右手拇指向下取消', () => {
  const down = () => {
    const h = thumbsUp();
    h.landmarks = h.landmarks.map(p => ({...p, y: 1 - p.y}));
    return h;
  };
  const send = (s: ThumbConfirmSelector, t: number, hands = [down()], id: string | null = 'chair-1', allowed = true) =>
    s.process(frame(t, hands), 4 / 3, id, allowed);
  it('仅支持确认的场景不会累计取消或发出取消请求', () => {
    const selector = new ThumbConfirmSelector();
    for (let t = 0; t <= 1500; t += 100) {
      expect(selector.process(frame(t, [down()]), 4/3, 'chair', true, false)).toBeNull();
      expect(selector.state.progress).toBe(0);
      expect(selector.state.phase).toBe('pose');
    }
  });
  it('向下稳定1 秒只取消一次，向上不触发取消', () => {
    const s = new ThumbConfirmSelector('down');
    for (let t = 0; t < 1000; t += 100) expect(send(s, t)).toBeNull();
    expect(s.state.action).toBe('cancel');
    expect(thumbFeedback(s.state)).toContain('取消');
    expect(send(s, 1000)).toBe('chair-1');
    for (let t = 1100; t <= 3500; t += 100) expect(send(s, t)).toBeNull();
    const up = new ThumbConfirmSelector('down');
    for (let t = 0; t <= 1000; t += 100) expect(send(up, t, [thumbsUp()])).toBeNull();
    const confirm = new ThumbConfirmSelector('up');
    for (let t = 0; t <= 1000; t += 100) expect(send(confirm, t)).toBeNull();
  });
  it('左手、张掌、低置信度、拖动和无预览不取消', () => {
    for (const hands of [[{...down(), side: 'Left' as const}], [hand()], [{...down(), score: .1}]]) {
      const s = new ThumbConfirmSelector('down');
      for (let t = 0; t <= 1000; t += 100) expect(send(s, t, hands)).toBeNull();
    }
    for (const id of [null, 'chair-1']) {
      const s = new ThumbConfirmSelector('down');
      for (let t = 0; t <= 1000; t += 100) expect(send(s, t, [down()], id, false)).toBeNull();
    }
  });
  it('丢手或更换预览中断计时，不能取消新的预览', () => {
    for (const lost of [true, false]) {
      const s = new ThumbConfirmSelector('down');
      for (let t = 0; t <= 400; t += 100) send(s, t);
      expect(send(s, 450, lost ? [] : [down()], lost ? 'chair-1' : 'chair-2')).toBeNull();
      for (let t = 500; t <= 1200; t += 100) expect(send(s, t, [down()], 'chair-2')).toBeNull();
    }
  });
});
