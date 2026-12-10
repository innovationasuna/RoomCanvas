import {mountObject} from './object.mjs';
import {mountReal} from './real.mjs';

const $ = selector => document.querySelector(selector);
const page = $('#page');
const params = new URLSearchParams(location.search);
const embedded = params.get('embedded') === '1' && parent !== window;
const roomId = params.get('room');
let catalog, dispose;

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function link(text, href, style) {
  const a = element('a', text, style);
  a.href = href;
  return a;
}
function template(id) {
  page.replaceChildren(document.getElementById(id).content.cloneNode(true));
}
function img(src, alt, style) {
  const image = element('img', null, style);
  image.src = src;
  image.alt = alt;
  return image;
}
const hash = (type, id) => '#' + type + '/' + encodeURIComponent(id);
const editor = (room, options = {}) => '/web/editor/?' + new URLSearchParams({showcase: '1', room, ...options});

function collection(title, type, entries) {
  const section = element('section', null, 'collection');
  section.append(element('h2', title));
  const list = element('div', null, 'cards');
  for (const entry of entries) {
    const card = link('', hash(type, entry.id), 'card');
    if (entry.cover) card.append(img(entry.cover, '', 'cover'));
    const copy = element('div', null, 'card-text');
    const status = type === 'room' ? entry.replay?.source || (entry.editable ? '可直接进入编辑器' : '待补充房间资源') :
      (entry.asset ? '查看过程与模型' : '查看流程说明');
    copy.append(element('strong', entry.name), element('p', entry.description), element('small', status + ' →'));
    card.append(copy);
    list.append(card);
  }
  section.append(list);
  if (!entries.length) section.append(element('p', '当前资源包还没有这类案例。'));
  return section;
}

function showRoom(entry) {
  template('room');
  $('h1').textContent = entry.name;
  $('.description').textContent = entry.description;
  if (entry.cover) $('.picture').append(img(entry.cover, entry.name + ' · 房间模型'));
  const note = [entry.replay?.source || '当前资源包尚未包含完整回放。'];
  if (entry.replay?.missingMedia) note.push('有 ' + entry.replay.missingMedia + ' 份回放媒体缺失，仍可观看其余记录。');
  const actions = $('.room-detail nav');
  if (entry.replay) actions.append(link('开始模拟重建 →', '/web/replay.html?' +
    new URLSearchParams({job: entry.replay.job, showcase: '1'}), 'primary'));
  if (entry.editable) actions.append(link('直接进入布置', editor(entry.id), 'secondary'));
  else note.push('缺少最终模型或物品清单，暂时无法编辑。');
  $('.source').textContent = note.join(' ');
  if (entry.photos.length) {
    const section = element('section', null, 'scans');
    section.append(element('h2', '现场扫描照片'));
    const gallery = $('.photos');
    gallery.before(section);
    section.append(gallery);
    entry.photos.forEach((url, index) => {
      const alt = '现场扫描视角 ' + (index + 1);
      const button = element('button');
      button.append(img(url, alt));
      button.onclick = () => {
        const dialog = element('dialog', null, 'photo-dialog');
        const close = element('button', '关闭');
        close.onclick = () => dialog.close();
        dialog.append(img(url, alt), close);
        document.body.append(dialog);
        dialog.onclose = () => dialog.remove();
        dialog.showModal();
      };
      gallery.append(button);
    });
  }
}

function showObject(entry) {
  template('object');
  dispose = mountObject({entry, rooms: catalog.rooms, embedded, roomId, onImport({run, axis, meters, room}) {
    if (embedded) parent.postMessage({type: 'showcase-import', run, axis, meters, room: roomId}, location.origin);
    else location.assign(editor(room, {run, axis, meters}));
  }});
}

function render() {
  dispose?.();
  dispose = null;
  const [route, id] = location.hash.slice(1).split('/');
  $('#back').hidden = embedded || !route || route === 'home';
  $('#back').href = route === 'cases' || route === 'real' ? '#home' : '#cases';
  $('#back').textContent = route === 'cases' || route === 'real' ? '返回欢迎页' : '案例列表';
  $('#close').hidden = !embedded;
  $('.brand').href = embedded ? '#objects' : '#home';
  if ((embedded && route !== 'object') || route === 'objects' || route === 'cases') {
    template('cases');
    if (!embedded && route === 'cases') $('.collections').append(collection('房间', 'room', catalog.rooms));
    else $('h1').textContent = '选择重建物品';
    $('.collections').append(collection('物品', 'object', catalog.objects));
  } else if (route === 'room' || route === 'object') {
    const entries = route === 'room' ? catalog.rooms : catalog.objects;
    const entry = entries.find(item => encodeURIComponent(item.id) === id);
    if (entry) (route === 'room' ? showRoom : showObject)(entry);
    else page.replaceChildren(element('h1', '没有找到这个案例'), link('返回案例列表', '#cases', 'secondary'));
  } else if (route === 'real') {
    template('real');
    dispose = mountReal(page);
  } else {
    template('home');
    const cover = catalog.rooms.find(room => room.cover)?.cover;
    if (cover) $('.hero-art').style.backgroundImage = 'url(' + JSON.stringify(cover) + ')';
  }
  document.title = (page.querySelector('h1')?.textContent || '模拟重建') + ' · RoomCanvas Showcase';
  window.scrollTo(0, 0);
}
$('#close').onclick = () => parent.postMessage({type: 'showcase-close'}, location.origin);
try {
  const response = await fetch('/showcase/catalog');
  if (!response.ok) throw new Error('案例服务未启动');
  catalog = await response.json();
  render();
  window.addEventListener('hashchange', render);
} catch (error) {
  page.replaceChildren(element('h1', '暂时无法打开展示程序'),
    element('p', '请从发布目录启动 RoomCanvas Showcase，并检查 data/manifest.json。' + error.message));
}
