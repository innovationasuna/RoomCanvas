import type { Hand, TrackingFrame } from '../shared/types';
import { validHand } from './number-mode';

export const THUMB_CONFIRM = { holdMs: 1000, releaseMs: 150, reverseRate: 2, lossMs: 200 } as const;
export interface ThumbFeedback {
  phase: 'missing' | 'uncertain' | 'ambiguous' | 'waiting' | 'blocked' | 'neutral' | 'pose' | 'confirming' | 'sent';
  progress: number;
  action?: 'cancel';
  retreating?: boolean;
}
const length = (v: number[]) => Math.hypot(...v);
const subtract = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
const distance = (a: number[], b: number[]) => length(subtract(a, b));
const cosine = (a: number[], b: number[]) => a.reduce((sum, n, i) => sum + n * b[i], 0) / Math.max(1e-10, length(a) * length(b));

// 右手拇指朝画面上方、其余四指收拢。允许侧掌，不要求掌面正对镜头。
export function isRightThumbsUp(hand: Hand, aspect = 4 / 3) {
  if (hand.side !== 'Right' || !validHand(hand) || !Number.isFinite(aspect) || aspect <= 0) return false;
  const p = hand.landmarks.map(v => [v.x * aspect, v.y, v.z * aspect]);
  const palm = (distance(p[0], p[5]) + distance(p[0], p[9]) + distance(p[0], p[17])) / 3;
  if (palm < 1e-5) return false;
  const folded = [5, 9, 13, 17].every(mcp => {
    const proximal = subtract(p[mcp + 1], p[mcp]);
    const middle = subtract(p[mcp + 2], p[mcp + 1]);
    const distal = subtract(p[mcp + 3], p[mcp + 2]);
    if ([proximal, middle, distal].some(v => length(v) < palm * .04)) return false;
    const reach = distance(p[mcp + 3], p[0]) / Math.max(1e-5, distance(p[mcp + 1], p[0]));
    return reach < .98 || ((cosine(proximal, middle) < .45 || cosine(middle, distal) < .35) && reach < 1.08);
  });
  const proximal = subtract(p[3], p[2]), distal = subtract(p[4], p[3]), thumb = subtract(p[4], p[2]);
  return folded && length(proximal) > palm * .12 && length(distal) > palm * .12 &&
    cosine(proximal, distal) > .65 && -thumb[1] > palm * .45 &&
    -thumb[1] / length(thumb) > .72 && -distal[1] > palm * .08 &&
    p[4][1] < Math.min(...[5, 9, 13, 17].map(i => p[i][1])) - palm * .12 &&
    distance(p[4], p[8]) > palm * .5;
}

// 朝下手型沿画面纵轴翻转后复用同一几何约束，左右手身份不变。
export function isRightThumbsDown(hand: Hand, aspect = 4 / 3) {
  return isRightThumbsUp({...hand, landmarks: hand.landmarks.map(p => ({...p, y: 1 - p.y}))}, aspect);
}

// 一次连续手型只发一次确认，并绑定当前预览；失踪、换手或换预览后不可续用计时。
export class ThumbConfirmSelector {
  private feedback: ThumbFeedback = { phase: 'missing', progress: 0 };
  constructor(private direction?: 'up' | 'down') {}
  get state(): ThumbFeedback { return {...this.feedback}; }
  private balance = 0;
  private previous: number | null = null;
  private preview: string | null = null;
  private sentSign = 0;
  private releaseSince: number | null = null;
  reset() {
    this.sentSign = 0;
    this.interrupt();
  }
  interrupt() {
    this.balance = 0;
    this.previous = null;
    this.preview = null;
    this.releaseSince = null;
    this.feedback = {phase: 'missing', progress: 0};
  }
  process(frame: TrackingFrame, aspect: number, previewId: string | null, allowed = true, allowCancel = true): string | null {
    const time = frame.timestamp;
    const gap = this.previous !== null && (time < this.previous || time - this.previous >= THUMB_CONFIRM.lossMs);
    if (gap || !Number.isFinite(time)) this.interrupt();
    const dt = this.preview === previewId ? time - (this.previous ?? time) : 0;
    this.previous = Number.isFinite(time) ? time : null;
    if (this.preview !== previewId) this.balance = 0;
    this.preview = previewId;
    const hands = frame.hands.filter(h => h.side === 'Right');
    const hand = hands.length === 1 && validHand(hands[0]) ? hands[0] : undefined;
    const sign = hand && isRightThumbsUp(hand, aspect) ? 1 : hand && isRightThumbsDown(hand, aspect) ? -1 : 0;

    if (this.sentSign) {
      if (hand && sign !== this.sentSign && Number.isFinite(time)) this.releaseSince ??= time;
      else this.releaseSince = null;
      if (this.releaseSince !== null && time - this.releaseSince >= THUMB_CONFIRM.releaseMs) {
        this.sentSign = 0;
        this.releaseSince = null;
        this.balance = 0;
      }
    }
    if (!previewId || !allowed || !Number.isFinite(time)) {
      this.balance = 0;
      this.preview = null;
      this.feedback = {phase: previewId ? 'blocked' : 'waiting', progress: 0};
      return null;
    }
    if (this.sentSign) {
      this.feedback = {phase:'sent', progress:1, ...(this.sentSign < 0 ? {action:'cancel' as const} : {})};
      return null;
    }
    if (!allowCancel && this.balance < 0) this.balance = 0;
    const oldSign = Math.sign(this.balance);
    let remaining = dt;
    if (oldSign && oldSign !== sign) {
      const rate = sign ? THUMB_CONFIRM.reverseRate : 1;
      const spent = Math.min(remaining, Math.abs(this.balance) / rate);
      this.balance -= oldSign * spent * rate;
      remaining -= spent;
    }
    const canAccumulate = sign > 0 ? this.direction !== 'down' :
      sign < 0 && allowCancel && this.direction !== 'up';
    if (canAccumulate) this.balance += sign * remaining;
    const progress = Math.min(1, Math.abs(this.balance) / THUMB_CONFIRM.holdMs);
    this.feedback = {phase: progress === 1 ? 'sent' : progress || canAccumulate ? 'confirming' : hand ? 'pose' : 'missing',
      progress, ...(progress && Math.sign(this.balance) !== sign ? {retreating:true} : {}), ...(this.balance < 0 || (!this.balance && sign < 0) ? {action: 'cancel' as const} : {})};
    if (progress < 1) return null;
    this.sentSign = Math.sign(this.balance);
    return previewId;
  }
}
