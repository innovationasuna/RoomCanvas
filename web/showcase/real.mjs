// The launcher owns profiles and SSH processes across page navigation.
export function mountReal(root) {
  const find = selector => root.querySelector(selector);
  const form = find('#real-form'), fields = form.elements;
  const history = find('#real-history'), message = find('#real-message'), submit = find('#real-submit');
  const checks = find('#real-checks'), steps = find('#real-steps');
  const pathButtons = [...root.querySelectorAll('[data-path]')];
  const lifetime = new AbortController();
  let state = {profiles: [], recent: null, active: null}, path = 'quick', busy = false;

  function feedback(text = '', error = false) {
    message.textContent = text;
    message.classList.toggle('real-error', error);
  }

  function clearChecks() {
    checks.hidden = true;
    steps.replaceChildren();
    submit.textContent = path === 'quick' ? '验证并进入' : '检查部署环境';
  }

  function showMode() {
    const mode = fields.mode.value;
    for (const label of root.querySelectorAll('[data-ssh]')) {
      label.hidden = mode === 'local';
      label.querySelector('input').disabled = mode === 'local';
    }
    find('#real-port-label').textContent = mode === 'gateway' ? '网关端口' : '网页服务端口';
    find('#real-endpoint').textContent = {
      gateway: '验证并进入时，将通过 SSH 为本次连接启动临时网页，使用服务器上已运行的重建网关。',
      ssh: '使用系统 OpenSSH 配置和密钥，转发服务器回环地址上的 RoomCanvas 网页服务。',
      local: '连接本机 127.0.0.1 上的 RoomCanvas 网页服务，支持已建立的端口转发。',
    }[mode];
  }

  function chooseProfile(name) {
    const profile = state.profiles.find(item => item.name === name);
    for (const key of ['name', 'host', 'project']) fields[key].value = profile?.[key] || '';
    fields.mode.value = profile?.mode || 'gateway';
    fields.port.value = profile?.port ?? (fields.mode.value === 'gateway' ? 7870 : 7880);
    history.value = profile?.name || '';
    find('#real-delete').hidden = !profile;
    showMode();
    clearChecks();
    feedback();
  }

  function updateState(next, selected = history.value) {
    state = next;
    history.replaceChildren(new Option('新建连接', ''));
    for (const item of state.profiles) {
      const label = item.name === state.recent ? item.name + '（最近使用）' : item.name;
      history.add(new Option(label, item.name));
    }
    history.value = state.profiles.some(p => p.name === selected) ? selected : '';
    find('#real-delete').hidden = !history.value;
    find('#real-active').textContent = state.active ? '已连接 · ' + state.active : '未连接';
    find('#real-disconnect').hidden = !state.active;
  }

  function toggleBusy(value) {
    busy = value;
    form.setAttribute('aria-busy', String(busy));
    form.querySelector('fieldset').disabled = busy;
    for (const control of [...pathButtons, history, find('#real-refresh'), find('#real-delete'),
      find('#real-disconnect'), find('#real-enter')]) control.disabled = busy;
  }

  function profile() {
    const ssh = fields.mode.value !== 'local';
    return {name: fields.name.value.trim(), mode: fields.mode.value, port: fields.port.valueAsNumber,
      host: ssh ? fields.host.value.trim() : '', project: ssh ? fields.project.value.trim() : ''};
  }

  function showSteps(items) {
    steps.replaceChildren();
    let expanded = false;
    const labels = {ready: '已就绪', action: '待处理', unknown: '待核实'};
    for (const item of items) {
      const step = document.createElement('details'), summary = document.createElement('summary');
      const status = document.createElement('span'), detail = document.createElement('p');
      status.className = 'real-step-status';
      status.textContent = labels[item.status] || labels.unknown;
      step.dataset.status = item.status;
      step.open = !expanded && item.status !== 'ready';
      expanded ||= step.open;
      summary.append(document.createTextNode(item.title), status);
      detail.textContent = item.detail;
      step.append(summary, detail);
      if (item.command) {
        const command = document.createElement('pre');
        command.tabIndex = 0;
        command.textContent = item.command;
        step.append(command);
      }
      steps.append(step);
    }
    const ready = items.filter(item => item.status === 'ready').length;
    find('#real-summary').textContent = '已就绪 ' + ready + ' / ' + items.length +
      (ready < items.length ? '。展开待处理步骤，按提示操作后重新检查。' : '。可以验证服务并进入真实重建。');
    submit.textContent = '重新检查环境';
    checks.hidden = false;
  }

  async function request(action, payload, pending, done) {
    if (busy) return;
    toggleBusy(true);
    feedback(pending);
    try {
      const options = {signal: lifetime.signal, cache: 'no-store'};
      if (payload !== undefined) Object.assign(options, {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload)});
      const response = await fetch('/showcase/real/' + action, options);
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || !Array.isArray(result.profiles)) {
        throw new Error(result?.error || '连接管理接口不可用，请确认正在运行新版 Showcase 启动器。');
      }
      if (!lifetime.signal.aborted) done(result);
    } catch (error) {
      if (!lifetime.signal.aborted) feedback(error instanceof TypeError ? '无法联系 Showcase 启动器。请检查启动窗口，然后重试。' : error.message, true);
    } finally {
      if (!lifetime.signal.aborted) toggleBusy(false);
    }
  }

  function refresh(initial = false) {
    return request('status', undefined, '正在读取连接状态…', result => {
      updateState(result);
      if (initial && state.recent) chooseProfile(state.recent);
      feedback();
    });
  }

  function connect() {
    if (!form.reportValidity()) return;
    const entry = profile();
    return request('connect', entry, '正在验证真实前端及重建服务…', result => {
      updateState(result, entry.name);
      const target = new URL(result.url);
      if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || target.username || target.password) {
        throw new Error('启动器未返回有效的本机入口，请重新验证连接。');
      }
      feedback('连接校验成功，正在进入真实重建。');
      location.assign(target.href);
    });
  }

  for (const button of pathButtons) {
    button.onclick = () => {
      path = button.dataset.path;
      for (const other of pathButtons) other.setAttribute('aria-pressed', String(other === button));
      find('#real-heading').textContent = button.textContent;
      find('#real-intro').textContent = path === 'quick'
        ? '校验网页、房间重建和物品重建服务，成功后进入真实重建页面。'
        : '检查现有环境，按结果补齐项目、依赖、模型和服务配置。已就绪的步骤可以跳过。';
      clearChecks();
      feedback();
    };
  }
  history.onchange = () => chooseProfile(history.value);
  form.oninput = () => {clearChecks(); feedback();};
  fields.mode.onchange = () => {
    fields.port.value = fields.mode.value === 'gateway' ? 7870 : 7880;
    showMode();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (path === 'quick') return void connect();
    checks.hidden = true;
    void request('inspect', profile(), '正在检查部署环境…', result => {
      updateState(result);
      showSteps(result.steps);
      feedback('环境检查完成。');
    });
  };
  find('#real-enter').onclick = connect;
  find('#real-refresh').onclick = () => refresh();
  find('#real-save').onclick = () => {
    if (!form.reportValidity()) return;
    const entry = profile();
    void request('save', {profile: entry, previous: history.value || undefined}, '正在保存…', result => {
      updateState(result, entry.name);
      feedback('已保存连接配置。');
    });
  };
  find('#real-delete').onclick = () => {
    const name = history.value;
    if (!name || !window.confirm('删除本机保存的连接配置「' + name + '」？')) return;
    void request('delete', {name}, '正在删除配置…', result => {
      updateState(result);
      chooseProfile('');
      feedback('已删除连接配置。');
    });
  };
  find('#real-disconnect').onclick = () => {
    void request('disconnect', {}, '正在断开连接…', result => {
      updateState(result);
      feedback('已断开连接。');
    });
  };
  window.addEventListener('pageshow', event => {if (event.persisted) void refresh();}, {signal: lifetime.signal});
  showMode();
  void refresh(true);
  return () => lifetime.abort();
}
