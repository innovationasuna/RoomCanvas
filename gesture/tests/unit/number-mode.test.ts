import { describe, it, expect } from 'vitest';
import { NumberModeSelector, classifyLeftNumber } from '../../src/gestures/number-mode';
import { hand, circleThree } from '../fixtures/hands';
import type { Hand } from '../../src/shared/types';
export function numberHand(digit: number, side: 'Left'|'Right' = 'Left'): Hand {
  const h = hand(side,false,.8);
  for (const mcp of [5,9,13,17].slice(digit)) h.landmarks[mcp+3] = {...h.landmarks[mcp],y:.73};
  h.landmarks[4] = { ...h.landmarks[1] }; // thumb folded
  h.world = h.landmarks.map(p=>({...p}));
  return h;
}
const frame=(timestamp:number,hands:Hand[])=>({timestamp,hands,inferenceMs:5});
function hold(selector:NumberModeSelector,h:Hand,from:number,allowed=true){let result=null;for(let t=from;t<=from+1000;t+=100)result=selector.process(frame(t,[h]),4/3,allowed) ?? result;return result;}
describe('左手数字模式',()=>{
 it('识别拇食指成圈的 3，普通捏合、右手及不完整三指不能冒充',()=>{
  const three=circleThree();
  expect(classifyLeftNumber(three)).toBe(3);
  const curved=circleThree();
  curved.landmarks[8].y=.40;curved.landmarks[4]={...curved.landmarks[8],x:curved.landmarks[8].x+.01};
  expect(classifyLeftNumber(curved)).toBe(3);
  expect(classifyLeftNumber(hand('Left',true))).toBeNull();
  expect(classifyLeftNumber({...three,side:'Right'})).toBeNull();
  const folded=circleThree();folded.landmarks[20]={...folded.landmarks[17],y:.73};
  expect(classifyLeftNumber(folded)).toBeNull();
  const apart=circleThree();apart.landmarks[4].x+=.2;
  expect(classifyLeftNumber(apart)).toBeNull();
 });
 it('成圈的 3 在镜像、旋转、缩放和宽屏画面中保持一致',()=>{
  for(const aspect of [4/3,16/9])for(const scale of [.5,1.5])for(const sign of [-1,1]){
   const h=circleThree(.5);
   h.landmarks=h.landmarks.map(p=>({x:.5+sign*(p.y-.5)*scale/aspect,y:.5+(p.x-.5)*scale,z:p.z*scale/aspect}));
   expect(classifyLeftNumber(h,aspect)).toBe(3);
  }
 });
 it('识别 1–4，四指配合拇指收回才是 4',()=>{
  expect([1,2,3,4].map(n=>classifyLeftNumber(numberHand(n)))).toEqual([1,2,3,4]);
  expect(classifyLeftNumber(hand('Left'))).toBeNull();expect(classifyLeftNumber(numberHand(0))).toBeNull();
  const wrong=numberHand(3);wrong.landmarks[8]={...wrong.landmarks[5],y:.73};wrong.landmarks[20]={...hand('Left').landmarks[20]};
  expect(classifyLeftNumber(wrong)).toBeNull();
 });
 it('对镜像、平面旋转和统一尺度保持一致',()=>{
  for(const digit of [1,2,3,4])for(const scale of [.5,2]){
   const h=numberHand(digit);h.landmarks=h.landmarks.map(p=>({x:.4-(p.y-.5)*scale,y:.5+(p.x-.5)*scale,z:p.z*scale}));
   expect(classifyLeftNumber(h)).toBe(digit);
  }
 });
 it('右手、低分、退化关键点和不确定手指不能触发',()=>{
  expect(classifyLeftNumber(numberHand(1,'Right'))).toBeNull();const h=numberHand(1);h.score=.7;expect(classifyLeftNumber(h)).toBeNull();
  h.score=.95;h.landmarks[8].x=NaN;expect(classifyLeftNumber(h)).toBeNull();
  const degenerate=numberHand(1);degenerate.landmarks=Array.from({length:21},()=>({x:.5,y:.5,z:0}));expect(classifyLeftNumber(degenerate)).toBeNull();
 });
 it('累计一秒触发一次，允许直接换数字',()=>{
  const s=new NumberModeSelector();
  expect(hold(s,numberHand(1),0)).toBe(1);
  expect(hold(s,numberHand(1),1100)).toBeNull();
  for(let t=2200;t<3100;t+=100)expect(s.process(frame(t,[numberHand(2)]),4/3,true)).toBeNull();
  expect(s.process(frame(3100,[numberHand(2)]),4/3,true)).toBe(2);
 });
 it('旧数字等速回退，新数字同步累计，切回时续接剩余进度',()=>{
  const s=new NumberModeSelector();
  for(let t=0;t<=400;t+=100)s.process(frame(t,[numberHand(1)]),4/3,true);
  s.process(frame(500,[]),4/3,true);expect(s.state.progress).toBe(.3);
  s.process(frame(600,[numberHand(3)]),4/3,true);expect(s.state.digit).toBe(3);expect(s.state.progress).toBe(.1);
  s.process(frame(700,[numberHand(1)]),4/3,true);expect(s.state.digit).toBe(1);expect(s.state.progress).toBe(.3);
  s.process(frame(850,[numberHand(3)]),4/3,true);expect(s.state.digit).toBe(3);expect(s.state.progress).toBe(.15);
 });
});

describe('真人收拢手指与左手检测反馈',()=>{
 it('指尖两节仍直但近端折回的自然握法也能识别 1/2/3',()=>{
  for(const digit of [1,2,3]){
   const h=numberHand(digit);
   for(const mcp of [5,9,13,17].slice(digit)){
    const p=h.landmarks[mcp];h.landmarks[mcp+1]={...p,y:p.y-.04,z:-.02};
    h.landmarks[mcp+2]={...p,y:p.y+.04,z:-.02};h.landmarks[mcp+3]={...p,y:p.y+.10,z:-.02};
   }
   expect(classifyLeftNumber(h)).toBe(digit);
  }
 });
 it('确认进度、数字与已识别状态分别输出',()=>{
  const s=new NumberModeSelector();s.process(frame(0,[numberHand(2)]),4/3,true);
  expect(s.state).toEqual({detected:true,digit:2,progress:0,phase:'confirming'});
  s.process(frame(100,[numberHand(2)]),4/3,true);s.process(frame(200,[numberHand(2)]),4/3,true);
  expect(s.state.progress).toBe(.2);for(let t=300;t<1000;t+=100)s.process(frame(t,[numberHand(2)]),4/3,true);
  expect(s.process(frame(1000,[numberHand(2)]),4/3,true)).toBe(2);
  expect(s.state).toEqual({detected:true,digit:2,progress:1,phase:'selected'});
 });
 it('区分没有左手、低置信度、双候选和被禁止切换',()=>{
  const s=new NumberModeSelector();s.process(frame(0,[]),4/3,true);expect(s.state.phase).toBe('missing');
  const low=numberHand(1);low.score=.7;s.process(frame(10,[low]),4/3,true);expect(s.state.phase).toBe('uncertain');
  s.process(frame(20,[numberHand(1),numberHand(1)]),4/3,true);expect(s.state.phase).toBe('ambiguous');
  s.process(frame(30,[numberHand(1)]),4/3,false);expect(s.state.phase).toBe('blocked');
  s.process(frame(40,[numberHand(1)]),4/3,true);expect(s.state.phase).toBe('confirming');
 });
});

it('数字 4 稳定确认一次，张掌重置后可再次确认，映射保持 1/2/3/4',async()=>{
 const {NUMBER_MODES}=await import('../../src/gestures/number-mode');
 expect(NUMBER_MODES).toEqual({1:'move',2:'height',3:'scale',4:'rotate'});
 const s=new NumberModeSelector();expect(hold(s,numberHand(4),0)).toBe(4);expect(hold(s,numberHand(4),1100)).toBeNull();
 for(const t of [2200,2300,2400])s.process(frame(t,[hand('Left',false,.8)]),4/3,true);
 expect(hold(s,numberHand(4),2500)).toBe(4);
});

it('移动模式中比回 1，只回退待切换进度',()=>{
 const s=new NumberModeSelector();
 const step=(t:number,d:number)=>s.process(frame(t,[numberHand(d)]),4/3,true,'move');
 for(let t=0;t<=400;t+=100)step(t,2);
 step(500,1);expect(s.state.digit).toBe(2);expect(s.state.progress).toBe(.3);
 step(600,1);step(700,1);
 for(let t=800;t<=2000;t+=100){
  expect(step(t,1)).toBeNull();
  expect(s.state.phase).toBe('selected');expect(s.state.progress).toBe(0);
 }
});
