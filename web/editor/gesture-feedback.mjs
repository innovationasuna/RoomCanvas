import {DIGIT_MODES, MODE_NAMES} from './gesture-camera.mjs';

const names = {...MODE_NAMES, rotate: '旋转', view: '观察'};
const progress = value => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

// Presentation follows real recognition and placement state; percentages are hold progress.
export function gestureFeedback({frame, mode = 'move', active = false, orbiting = false, dual = false, busy = false, target = {}, lifecycle = 'tracking'} = {}) {
  const left = frame?.leftDetection || {phase: 'missing'}, right = frame?.rightConfirmation || {};
  const leftSeen = !!left.detected, rightSeen = !!frame?.operator;
  const uncertain = phase => ['uncertain', 'ambiguous'].includes(phase);
  const hand = (seen, phase, held = false) => uncertain(phase)
    ? {state: 'uncertain', label: phase === 'ambiguous' ? '请分开双手' : '识别不稳定'}
    : {state: seen ? 'seen' : 'missing', label: seen ? held ? '捏合中' : '已识别' : '未入镜'};
  const result = {
    mode, modeName: names[mode] || names.move,
    left: hand(leftSeen, left.phase), right: hand(rightSeen, right.phase, frame?.operator?.pinching),
    candidate: null, modeProgress: null, confirmProgress: null,
    leftHint: '左手比 1 / 2 / 3 / 4，保持片刻切换动作。',
    state: 'waiting', title: '把双手放入画面', detail: '让手掌完整入镜，避免遮挡手指。',
  };
  if (lifecycle !== 'tracking') {
    const messages = {
      starting: ['正在开启摄像头', '准备好后，将双手完整放入画面。'],
      paused: ['识别已暂停', '重新伸出双手，松开捏合后继续。'],
      off: ['手势已关闭', '再次点击侧栏手势图标，即可开启。'],
      error: ['摄像头暂不可用', '请查看下方提示后重试。'],
    };
    [result.title, result.detail] = messages[lifecycle] || messages.paused;
    result.left = hand(false); result.right = hand(false);
    return result;
  }
  const candidate = DIGIT_MODES[left.digit];
  if (left.phase === 'confirming' && candidate && candidate !== mode && !busy && !active && !dual) {
    result.candidate = candidate; result.modeProgress = progress(left.progress);
    result.leftHint = left.retreating ? `切换至「${names[candidate]}」的进度正在回退。` : `保持手势，切换至「${names[candidate]}」。`;
  } else if (left.phase === 'selected' && candidate === mode) result.leftHint = `已选择「${names[candidate]}」，直接比出其他数字即可切换。`;
  else if (left.phase === 'neutral') result.leftHint = '比出数字并保持 1 秒选择动作。';
  else if (left.phase === 'pose') result.leftHint = '比 1 / 2 / 4 指；3 为拇食指成圈，其余三指伸出。';
  else if (left.phase === 'blocked') result.leftHint = frame?.rightHeld ? '先松开右手，再切换动作。' : '当前操作结束后，可切换动作。';
  else if (uncertain(left.phase)) result.leftHint = left.phase === 'ambiguous' ? '请分开双手，让左手掌心朝向摄像头。' : '让左手保持稳定，五指完整入镜。';

  const next = (title, detail, state = 'waiting') => Object.assign(result, {title, detail, state});
  if (dual) return next('正在缩放场景', '双手拉开或靠近，松手结束缩放。', 'active');
  if (orbiting) return next('正在调整视角', '移动右手转动视角，松开捏合结束。', 'active');
  if (active) return next(`正在${{move: '移动物品', height: '抬高物品', rotate: '旋转物品', scale: '缩放场景', view: '观察场景'}[mode] || '调整物品'}`, ['scale', 'view'].includes(mode) ? '松开右手结束镜头操作。' : '松开右手保留预览，满意后竖拇指确认。', 'active');
  if (result.candidate && !target.previewId) return next(left.retreating ? '模式切换进度回退中' : '保持左手，等待动作切换', result.leftHint, 'active');
  if (uncertain(right.phase)) return next('调整右手的位置', right.phase === 'ambiguous' ? '分开双手，让右手清楚入镜。' : '让右手保持稳定，避免遮挡手指。', 'attention');
  if (!rightSeen && !(right.phase === 'confirming' && right.progress > 0)) return leftSeen ? next('请伸出右手', '右手捏合物品进行操作，松手保留预览。') : result;
  if (right.phase === 'sent') return next(right.action === 'cancel' ? '取消请求已发送' : '确认请求已发送', '操作结果请看场景中的提示。', 'submitted');
  if (target.allowed) {
    result.confirmProgress = right.phase === 'confirming' ? progress(right.progress) : null;
    if (right.retreating && right.phase === 'confirming') return next(right.action === 'cancel' ? '取消进度回退中' : '确认进度回退中', '恢复原手势可继续累计。', 'confirming');
    return next(right.phase === 'confirming' ? (right.action === 'cancel' ? '保持拇指向下，正在取消' : '保持竖拇指，正在确认') : '拇指向上确认，向下取消', '四指收拢，保持 1 秒；取消会恢复原位置。', 'confirming');
  }
  if (busy || target.previewId) return next('等待当前操作结束', '松开双手，完成放置检查后再确认。');
  if (frame?.operator?.pinching) return next('已识别捏合手势', '先松开，对准物品后再次捏合。', 'active');
  return next('捏合物品开始调整', '松手保留预览，满意后竖拇指确认。', 'ready');
}

export function mountGestureFeedback(root) {
  const $ = selector => root.querySelector(selector);
  const nodes = Object.fromEntries(['left-state', 'right', 'left-tracking', 'right-tracking', 'left', 'next', 'next-title', 'progress', 'confirm-meter', 'confirm-percent', 'confirm-progress'].map(key => [key, $(`#gesture-${key}`)]));
  const buttons = [...root.querySelectorAll('[data-gesture-mode]')];
  const retreats = new Map();
  let latest = {lifecycle: 'off', mode: 'move'};
  const text = (node, value) => {if (node.textContent !== value) node.textContent = value;};
  const state = (node, value) => {if (node.dataset.state !== value) node.dataset.state = value;};
  function meter(group, output, input, value) {
    group.hidden = value === null;
    const amount = Math.round((value || 0) * 100);
    text(output, `${amount}%`);
    if (input.value !== amount / 100) input.value = amount / 100;
  }
  function update(payload) {
    latest = payload;
    const value = gestureFeedback(payload);
    text(nodes['left-state'], value.left.label); text(nodes.right, value.right.label);
    state(nodes['left-tracking'], value.left.state); state(nodes['right-tracking'], value.right.state);
    text(nodes.left, value.leftHint);
    text(nodes['next-title'], value.title); state(nodes.next, value.state);
    nodes.progress.hidden = value.modeProgress === null;
    nodes.progress.value = value.modeProgress ?? 0;
    meter(nodes['confirm-meter'], nodes['confirm-percent'], nodes['confirm-progress'], value.confirmProgress);
    for (const button of buttons) {
      const candidate = button.dataset.gestureMode === value.candidate;
      const advancing = candidate && !payload.frame?.leftDetection?.retreating;
      const cube = button.querySelector('.rc-mode-cube');
      if (button.dataset.candidate === 'true' && !advancing && button.dataset.gestureMode !== value.mode &&
          !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // Capture the rendered size before changing state. Later recognition frames
        // can advance another button without shortening this button's return.
        const start = getComputedStyle(cube).getPropertyValue('--rc-hold');
        const shrinkMs = Number(start) * 1000;
        const duration = shrinkMs + 140;
        const animation = cube.animate([
          {'--rc-hold': start, opacity: 1, offset: 0},
          {'--rc-hold': '0', opacity: 1, offset: shrinkMs / duration},
          {'--rc-hold': '0', opacity: 0, offset: 1},
        ], {duration, easing: 'linear'});
        retreats.set(button, animation);
        animation.onfinish = () => {
          if (retreats.get(button) === animation) retreats.delete(button);
        };
      }
      if (advancing || button.dataset.gestureMode === value.mode || payload.lifecycle && payload.lifecycle !== 'tracking') {
        retreats.get(button)?.cancel();
        retreats.delete(button);
      }
      if (advancing) button.style.setProperty('--hold-target', String(value.modeProgress));
      if (button.dataset.candidate !== String(advancing)) button.dataset.candidate = String(advancing);
    }
  }
  update(latest);
  return {update, setMode(mode) {update({...latest, mode});}};
}
