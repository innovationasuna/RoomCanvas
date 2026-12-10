import {metricScale, readAsset} from './object-import.mjs';

// The room stays mounted behind the object replay. Closing the dialog releases its
// WebGL context and leaves the editor's camera, entities, layout and undo history intact.
export function mountShowcaseImport({room, busy, place, toast}) {
  const dialog = document.querySelector('#showcase-dialog');
  const share = document.querySelector('#mobile-share');
  const button = document.createElement('button');
  button.id = 'showcase-object'; button.type = 'button'; button.className = 'rc-tool';
  button.textContent = '重建物品'; button.setAttribute('aria-haspopup', 'dialog');
  share.before(button);
  document.querySelector('#add-object-label').textContent = '模拟重建物品';
  document.querySelector('#add-object-state').textContent = '回看过程，按尺寸放进房间';
  const check = () => {
    const message = busy();
    if (message) throw new Error(message);
  };
  let loading = false;
  async function importSelection({run, axis, meters}) {
    if (loading) return;
    try {
      check();
      if (typeof run !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(run)) throw new Error('物品案例编号无效');
      loading = true;
      const asset = await readAsset(run);
      const scale = metricScale(asset.base, axis, meters);
      check();
      await place(run, asset, scale);
    } catch (error) {
      toast(`导入失败：${error.message || error}`);
    } finally {
      loading = false;
    }
  }
  function open() {
    const message = busy();
    if (message || loading) return toast(message || '正在载入物品，请稍候');
    if (dialog.open) return;
    const frame = document.createElement('iframe');
    const url = new URL('../showcase/', location.href);
    url.search = new URLSearchParams({embedded: '1', room});
    url.hash = 'objects';
    frame.title = '物品模拟重建'; frame.src = url;
    dialog.append(frame);
    function close() {
      window.removeEventListener('message', receive);
      dialog.removeEventListener('cancel', cancel);
      dialog.close();
      frame.remove();
    }
    function cancel(event) {
      event.preventDefault();
      close();
    }
    function receive(event) {
      if (!dialog.open || event.origin !== location.origin || event.source !== frame.contentWindow) return;
      const data = event.data;
      if (data?.type === 'showcase-close') close();
      if (data?.type === 'showcase-import' && data.room === room) {
        close();
        void importSelection(data);
      }
    }
    window.addEventListener('message', receive);
    dialog.addEventListener('cancel', cancel);
    dialog.showModal();
  }
  button.onclick = document.querySelector('#add-object').onclick = open;

  // A standalone object page can open a fresh room. Consume its import intent once;
  // refresh/back then operate on the room alone, even if a download failed.
  const url = new URL(location.href);
  if (url.searchParams.has('run')) {
    const p = url.searchParams;
    const selection = {run: p.get('run'), axis: p.get('axis'), meters: Number(p.get('meters'))};
    for (const key of ['run', 'axis', 'meters']) p.delete(key);
    window.history.replaceState(window.history.state, '', url);
    void importSelection(selection);
  }
}
