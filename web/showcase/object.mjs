import {metricScale, savedMeasurement, sizeInMeters} from '../editor/object-import.mjs';

const isVideo = url => /\.(mp4|webm|ogv)$/i.test(new URL(url, location.href).pathname);
const mediaTitle = {photos: '原始照片', masks: '前景分割', depth: '深度估计'};

export function mountObject({entry, rooms, embedded, roomId, onImport}) {
  const page = document.getElementById('page'), find = selector => page.querySelector(selector);
  const abort = new AbortController();
  const form = find('#calibration'), {axis, meters, room} = form.elements;
  const submit = form.querySelector('button'), note = find('.missing');
  const host = find('.preview'), media = find('.media'), strip = find('.media-strip');
  const caption = find('.caption'), diagram = find('.diagram');
  const play = find('#play'), speed = find('#speed'), replayFormation = find('#replay-formation');
  const stages = entry.stages?.length ? entry.stages : [
    {title: '查看模型与尺寸', description: '选择实测边并输入长度，即可按比例放入房间。', view: 'measure', media: []},
  ];
  let index = 0, shot = 0, playing = false, timer, asset, assetError, viewer, viewerError;
  let loadingViewer = false, submitting = false;
  const meshIndex = stages.findIndex(s => s.view === 'mesh');
  let formation = 'idle', generation = 0, returnToResult = -1;
  const stage = () => stages[index];
  const modelStage = () => ['mesh', 'measure'].includes(stage().view);
  const sources = () => stage().media?.length ? stage().media : index === 0 ? entry.photos || [] : [];
  const editableRooms = rooms.filter(r => r.editable);
  for (const r of editableRooms) room.add(new Option(r.name, r.id));
  if (roomId && editableRooms.some(r => r.id === roomId)) room.value = roomId;
  find('#choose-room').hidden = embedded || !editableRooms.length;
  find('.object-head h1').textContent = entry.name;
  find('.object-head .description').textContent = entry.description;

  // Only a user edit (or the original saved measurement) sets the physical scale.
  function describeSize() {
    submit.disabled = true;
    const output = form.querySelector('output');
    if (!asset) return;
    try {
      const scale = metricScale(asset.base, axis.value, meters.valueAsNumber);
      const [w, h, d] = sizeInMeters(asset.base, scale);
      const format = value => value.toLocaleString('zh-CN', {maximumSignificantDigits: 4});
      output.textContent = '宽 ' + format(w) + ' × 深 ' + format(d) + ' × 高 ' + format(h) + ' 米';
      submit.disabled = submitting || !(embedded ? roomId : room.value);
    } catch (error) {
      output.textContent = error.message;
    }
  }
  axis.onchange = () => {
    // Preserve the calibrated dimensions when switching the reference edge.
    const previous = axis.dataset.previous;
    if (asset && previous && meters.valueAsNumber > 0) {
      const length = meters.valueAsNumber * asset.base.lengths[axis.value] / asset.base.lengths[previous];
      if (Number.isFinite(length)) meters.value = String(Number(length.toPrecision(7)));
    }
    axis.dataset.previous = axis.value;
    viewer?.show(stage().view, axis.value);
    describeSize();
  };
  axis.dataset.previous = axis.value;
  meters.oninput = room.onchange = describeSize;
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || !form.reportValidity()) return;
    submitting = true;
    describeSize();
    try {
      await onImport({run: entry.id, axis: axis.value, meters: meters.valueAsNumber, room: embedded ? roomId : room.value});
    } catch (error) {
      if (!abort.signal.aborted) note.textContent = '导入失败，' + error.message;
    } finally {
      submitting = false;
      if (!abort.signal.aborted) describeSize();
    }
  };

  const metadata = (async () => {
    if (!entry.asset) return;
    try {
      const response = await fetch(entry.asset, {signal: abort.signal});
      if (!response.ok) throw new Error('尺寸数据未能读取');
      const record = await response.json();
      if (abort.signal.aborted) return;
      asset = record;
      const saved = savedMeasurement(asset);
      if (saved) {
        axis.value = axis.dataset.previous = saved.axis;
        meters.value = String(+saved.meters.toPrecision(7));
        meters.title = '案例保存的标定值，可以按新的测量结果修改';
      }
    } catch (error) {
      if (!abort.signal.aborted) assetError = error.message;
    }
  })();

  function showModel() {
    const measure = stage().view === 'measure';
    host.hidden = !entry.model || !!viewerError;
    form.hidden = !measure || !asset;
    note.textContent = '';
    if (!entry.model) {
      caption.textContent = '本地资源包缺少已发布的物品模型';
      return;
    }
    if (measure) {
      if (!asset) note.textContent = assetError || (entry.asset ? '正在读取标定数据…' : '当前资源包缺少尺寸元数据。');
      else if (!editableRooms.length && !embedded) note.textContent = '当前资源包缺少可编辑的房间。';
      else if (savedMeasurement(asset)) note.textContent = '已载入案例保存的标定值，可按实测长度调整。';
      describeSize();
    }
    if (viewerError) {
      caption.textContent = '模型预览未能打开';
      note.textContent = viewerError;
    } else if (viewer) {
      caption.textContent = measure ? '模型实测轴 · 拖动旋转，滚轮缩放'
        : asset?.showcaseScan?.positions?.length ? 'DA3 前景点 · 照片取色 · 模型成形示意' : '模型表面取样 · 成形示意';
      viewer.show(stage().view, axis.value);
      if (!measure && (formation === 'idle' || formation === 'waiting-paused')) {
        const paused = formation === 'waiting-paused';
        startFormation();
        if (paused) {
          formation = 'paused';
          viewer.setFormationPaused(true);
        }
      }
    } else {
      caption.textContent = '正在载入本地模型…';
      if (!loadingViewer) void loadViewer();
    }
  }

  async function loadViewer() {
    loadingViewer = true;
    try {
      const [{createViewer}] = await Promise.all([import('./viewer.mjs'), metadata]);
      if (abort.signal.aborted) return;
      const next = await createViewer(host, {url: entry.model, asset, name: entry.name, signal: abort.signal});
      if (abort.signal.aborted) {next.dispose(); return;}
      viewer = next;
    } catch (error) {
      if (abort.signal.aborted) return;
      viewerError = '请确认模型文件可读，且浏览器已启用 WebGL 2。' + (error.message || '');
    }
    if (modelStage()) {
      showModel();
      updateControls();
      schedule();
    }
  }

  function startFormation() {
    const current = generation;
    formation = 'running';
    viewer.playFormation({speed: Number(speed.value), onEnd: () => queueMicrotask(() => {
      if (abort.signal.aborted || generation !== current) return;
      formation = 'finished';
      if (returnToResult >= 0) select(returnToResult);
      else if (playing && index + 1 < stages.length) select(index + 1);
      else {
        setPlaying(false);
        updateControls();
      }
    })});
  }

  function still(src, label) {
    const el = document.createElement(isVideo(src) ? 'video' : 'img');
    if (el.tagName === 'VIDEO') {
      el.controls = true;
      el.playsInline = true;
      el.setAttribute('aria-label', label);
    } else el.alt = label;
    el.onerror = () => {
      if (el.isConnected && !abort.signal.aborted) note.textContent = '这个视角的文件未能显示，可以切换到其他视角。';
    };
    el.src = src;
    return el;
  }

  function showMedia() {
    const urls = sources(), src = urls[shot], view = stage().view;
    const label = mediaTitle[view] || stage().title;
    if (!src) {
      diagram.hidden = false;
      diagram.dataset.phase = String(index);
      caption.textContent = '流程示意 · 本地资源包未收录本阶段图像';
      return;
    }
    media.hidden = false;
    const current = still(src, entry.name + ' · ' + label);
    const photo = entry.photos?.[shot];
    if (view === 'masks' && photo && !isVideo(src)) {
      // The run keeps photos and masks in matching view order. Keep the cut in screen coordinates.
      const foreground = document.createElement('div'), divider = document.createElement('span');
      foreground.className = 'mask-layer';
      foreground.append(current);
      divider.className = 'mask-divider';
      const slider = document.createElement('input');
      slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = '46';
      slider.className = 'mask-slider'; slider.setAttribute('aria-label', '拖动分割线，对比原始照片与前景蒙版');
      const update = () => media.style.setProperty('--mask-split', slider.value + '%');
      slider.oninput = update; update();
      media.append(still(photo, '分割前的照片'), foreground, divider, slider);
      caption.textContent = '原始照片 / 前景蒙版 · 拖动比较';
    } else {
      media.append(current);
      caption.textContent = label + ' · 视角 ' + (shot + 1) + ' / ' + urls.length;
    }
    if (urls.length > 1) {
      strip.hidden = false;
      for (const [i, file] of urls.entries()) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'shot';
        btn.setAttribute('aria-label', '查看视角 ' + (i + 1));
        btn.setAttribute('aria-pressed', String(i === shot));
        if (!isVideo(file)) {
          const thumbnail = document.createElement('img');
          thumbnail.alt = ''; thumbnail.src = file; btn.append(thumbnail);
        }
        const text = document.createElement('span');
        text.textContent = '视角 ' + (i + 1);
        btn.append(text); btn.onclick = () => {setPlaying(false); shot = i; display(); strip.children[i]?.focus();};
        strip.append(btn);
      }
    }
  }

  const stepButtons = stages.map((s, i) => {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = s.title;
    button.onclick = () => {setPlaying(false); select(i);};
    find('.steps').append(button);
    return button;
  });
  function display() {
    media.querySelector('video')?.pause();
    media.replaceChildren(); strip.replaceChildren();
    form.hidden = media.hidden = strip.hidden = host.hidden = diagram.hidden = true;
    note.textContent = '';
    find('.step-detail h2').textContent = stage().title;
    find('.step-detail p').textContent = stage().description;
    stepButtons.forEach((button, i) => {
      if (i === index) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    if (modelStage()) showModel();
    else showMedia();
    updateControls();
    schedule();
  }
  function updateControls() {
    const last = index === stages.length - 1;
    const paused = formation === 'paused' || formation === 'waiting-paused';
    const active = formation === 'running' || (playing && !paused);
    play.textContent = active ? '暂停' : paused ? '继续播放'
      : last ? '重新播放全过程' : index || shot ? '继续播放' : '开始回放';
    play.setAttribute('aria-pressed', String(active));
    replayFormation.hidden = meshIndex < 0 || !entry.model || !!viewerError ||
      !(stage().view === 'measure' || formation === 'finished');
  }
  function select(i, afterReplay = -1) {
    generation++;
    formation = 'idle';
    returnToResult = afterReplay;
    index = i;
    shot = 0;
    if (stage().view === 'measure' && index === stages.length - 1) setPlaying(false);
    if (!modelStage()) viewer?.show('hidden', axis.value);
    display();
  }
  function setPlaying(value) {playing = value; clearTimeout(timer);}
  function schedule() {
    clearTimeout(timer);
    if (!playing || abort.signal.aborted || formation === 'paused') return;
    if (stage().view === 'mesh' && entry.model && !viewerError) return;
    timer = setTimeout(() => {
      if (!modelStage() && shot + 1 < sources().length) {shot++; display(); return;}
      if (index === stages.length - 1) {setPlaying(false); display(); return;}
      select(index + 1);
    }, (modelStage() ? 4000 : 2500) / Number(speed.value));
  }
  play.onclick = () => {
    if (stage().view === 'mesh' && entry.model && !viewer && !viewerError && playing) {
      formation = formation === 'waiting-paused' ? 'idle' : 'waiting-paused';
      updateControls();
      return;
    }
    if (formation === 'running' || formation === 'paused') {
      const paused = formation === 'running';
      formation = paused ? 'paused' : 'running';
      viewer.setFormationPaused(paused);
      updateControls();
      return;
    }
    const restart = !playing && index === stages.length - 1;
    setPlaying(!playing);
    if (restart) select(0);
    else if (formation === 'finished') select(index + 1);
    else display();
  };
  replayFormation.onclick = () => {
    setPlaying(false);
    select(meshIndex, stage().view === 'measure' ? index : -1);
  };
  speed.onchange = () => {viewer?.setFormationSpeed(Number(speed.value)); schedule();};
  find('#result').onclick = () => {setPlaying(false); select(stages.length - 1);};
  metadata.then(() => {if (!abort.signal.aborted && modelStage()) showModel();});
  display();
  return () => {
    abort.abort();
    clearTimeout(timer);
    media.querySelector('video')?.pause();
    viewer?.dispose();
  };
}
