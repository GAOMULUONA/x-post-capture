'use strict';

const DEFAULTS = Object.freeze({
  folder: 'X-Post-Captures',
  scale: 2,
  original: true,
  meta: true,
  saveMedia: false,
  hlsMerge: false,
  gifConvert: false,
  outputMode: 'files',
  helperEnabled: true,
  helperUrl: 'http://127.0.0.1:18777',
  helperToken: '',
});

const $ = (id) => document.getElementById(id);
const statusEl = $('status');
let statusTimer = 0;
let folderTimer = 0;
let helperTimer = 0;
let helperConnected = false;
let choosingFolder = false;

const OUTPUT_HINTS = Object.freeze({
  files: '',
  'files+zip': '',
  'zip-only': '仅 ZIP 为归档模式：本次一键收藏完整完成且 ZIP 校验成功后，删除该帖原文件，只保留 ZIP；之后再次「一键收藏」会按未收藏重新采集（可能生成新的 ZIP，如 <帖子ID> (1).zip），不会读取旧 ZIP 做增量补全。需要后续增量请选「原文件 + ZIP」。',
});

function normalizeOutputMode(value) {
  return Object.prototype.hasOwnProperty.call(OUTPUT_HINTS, value) ? value : 'files';
}

function updateOutputHint() {
  const select = $('outputMode');
  const hint = $('outputHint');
  if (!select || !hint) return;
  const mode = normalizeOutputMode(select.value);
  hint.textContent = OUTPUT_HINTS[mode];
  hint.classList.toggle('warn', mode === 'zip-only');
}

function flashStatus(text) {
  statusEl.textContent = text;
  statusEl.classList.add('saved');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    statusEl.textContent = '设置自动保存';
    statusEl.classList.remove('saved');
  }, 1800);
}

function setRootMessage(text, kind = '') {
  const el = $('rootMessage');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'root-message' + (kind ? ' ' + kind : '');
}

function showHelperRoot(root, editable, emptyLabel = '未连接 Helper') {
  helperConnected = Boolean(root && editable);
  const rootEl = $('helperRoot');
  if (rootEl) {
    rootEl.textContent = root || emptyLabel;
    rootEl.title = root || '';
    rootEl.classList.toggle('ready', helperConnected);
  }
  const chooseBtn = $('chooseFolder');
  if (chooseBtn && !choosingFolder) chooseBtn.disabled = !helperConnected;
}

async function save(partial) {
  try {
    await chrome.storage.sync.set(partial);
    flashStatus('已保存 ✓');
  } catch (err) {
    statusEl.textContent = '保存失败';
    statusEl.classList.remove('saved');
  }
}

async function pingHelper() {
  const enabled = $('helperEnabled');
  const status = $('helperStatus');
  if (!enabled.checked) {
    status.textContent = '未启用';
    status.className = 'helper-status';
    status.title = '';
    showHelperRoot(null, false, 'Helper 未启用');
    setRootMessage('');
    return;
  }
  status.textContent = '检测中…';
  status.className = 'helper-status';
  status.title = '';
  try {
    const result = await chrome.runtime.sendMessage({ type: 'XPC_HELPER_PING' });
    if (result && result.ok) {
      status.textContent = `已连接${result.version ? ' · v' + result.version : ''}`;
      status.className = 'helper-status ok';
      showHelperRoot(result.downloadRoot || null, Boolean(result.downloadRoot));
      status.title = [
        result.name || 'x-post-capture-helper',
        result.downloadRoot ? `输出根目录：${result.downloadRoot}` : '',
        result.browser ? `浏览器：${result.browser}` : '',
        result.ffmpeg
          ? (result.ffmpeg.available
            ? 'GIF 转码 / HLS 合并：ffmpeg 可用'
            : `GIF 转码 / HLS 合并：ffmpeg 不可用${result.ffmpeg.error ? '（' + result.ffmpeg.error + '）' : ''}`)
          : '',
      ].filter(Boolean).join('\n');
    } else {
      status.textContent = `未连接${result && result.error ? '：' + result.error : ''}`;
      status.className = 'helper-status err';
      status.title = status.textContent;
      showHelperRoot(null, false);
    }
  } catch (err) {
    status.textContent = '未连接：' + ((err && err.message) || '后台无响应');
    status.className = 'helper-status err';
    status.title = status.textContent;
    showHelperRoot(null, false);
  }
}

async function init() {
  try {
    $('version').textContent = 'v' + chrome.runtime.getManifest().version;
  } catch {                                }

  let stored = {};
  try {
    stored = await chrome.storage.sync.get(DEFAULTS);
  } catch {                    }
  const settings = { ...DEFAULTS, ...(stored || {}) };

  const folderInput = $('folder');
  folderInput.value = settings.folder || DEFAULTS.folder;
  $('scale').value = Number(settings.scale) === 1 ? '1' : '2';
  $('original').checked = settings.original !== false;
  $('meta').checked = settings.meta !== false;
  const saveMedia = settings.saveMedia === true;
  $('saveMedia').checked = saveMedia;
  const hlsMerge = saveMedia && settings.hlsMerge === true;
  $('hlsMerge').checked = hlsMerge;
  const gifConvert = saveMedia && settings.gifConvert === true;
  $('gifConvert').checked = gifConvert;
  const outputMode = normalizeOutputMode(settings.outputMode);
  $('outputMode').value = outputMode;
  const cleanup = {};
  if (settings.hlsMerge === true && !hlsMerge) cleanup.hlsMerge = false;
  if (settings.gifConvert === true && !gifConvert) cleanup.gifConvert = false;
  if (settings.outputMode !== outputMode) cleanup.outputMode = 'files';
  if (Object.keys(cleanup).length) {
                                                                               
    chrome.storage.sync.set(cleanup).catch(() => {});
  }
  const helperEnabled = $('helperEnabled');
  const helperUrl = $('helperUrl');
  const helperToken = $('helperToken');
  const helperTest = $('helperTest');
  helperEnabled.checked = settings.helperEnabled !== false;
  helperUrl.value = settings.helperUrl || DEFAULTS.helperUrl;
  helperToken.value = settings.helperToken || '';

  folderInput.addEventListener('input', () => {
    clearTimeout(folderTimer);
    folderTimer = setTimeout(() => {
      const value = folderInput.value.trim();
      if (!value) return;                                          
      save({ folder: value.slice(0, 120) });
    }, 450);
  });

  folderInput.addEventListener('blur', () => {
    clearTimeout(folderTimer);
    let value = folderInput.value.trim().slice(0, 120);
    if (!value) {
      value = DEFAULTS.folder;
      folderInput.value = value;
    }
    save({ folder: value });
  });

  folderInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      folderInput.blur();
    }
  });

  $('scale').addEventListener('change', (event) => {
    save({ scale: Number(event.target.value) === 1 ? 1 : 2 });
  });

  $('original').addEventListener('change', (event) => {
    save({ original: event.target.checked });
  });

  $('meta').addEventListener('change', (event) => {
    save({ meta: event.target.checked });
  });

  $('saveMedia').addEventListener('change', (event) => {
    const checked = event.target.checked;
    if (!checked && ($('gifConvert').checked || $('hlsMerge').checked)) {
      $('gifConvert').checked = false;
      $('hlsMerge').checked = false;
      save({ saveMedia: false, gifConvert: false, hlsMerge: false });
    } else {
      save({ saveMedia: checked });
    }
  });

  $('hlsMerge').addEventListener('change', (event) => {
    const checked = event.target.checked;
    if (checked && !$('saveMedia').checked) {
      $('saveMedia').checked = true;
      save({ saveMedia: true, hlsMerge: true });
    } else {
      save({ hlsMerge: checked });
    }
  });

  $('gifConvert').addEventListener('change', (event) => {
    const checked = event.target.checked;
    if (checked && !$('saveMedia').checked) {
      $('saveMedia').checked = true;
      save({ saveMedia: true, gifConvert: true });
    } else {
      save({ gifConvert: checked });
    }
  });

  $('outputMode').addEventListener('change', (event) => {
    const mode = normalizeOutputMode(event.target.value);
    event.target.value = mode;
    updateOutputHint();
    save({ outputMode: mode });
  });
  updateOutputHint();

  helperEnabled.addEventListener('change', async () => {
    await save({ helperEnabled: helperEnabled.checked });
    await pingHelper();
  });

  helperUrl.addEventListener('input', () => {
    const value = helperUrl.value.trim();
    if (!value) return;
    clearTimeout(helperTimer);
    helperTimer = setTimeout(() => save({ helperUrl: value.slice(0, 120) }), 450);
  });

  helperToken.addEventListener('input', () => {
    clearTimeout(helperTimer);
    helperTimer = setTimeout(() => save({ helperToken: helperToken.value.trim().slice(0, 200) }), 450);
  });

  const commitHelper = async () => {
    clearTimeout(helperTimer);
    let url = helperUrl.value.trim().slice(0, 120);
    if (!url) {
      url = DEFAULTS.helperUrl;
      helperUrl.value = url;
    }
    const token = helperToken.value.trim().slice(0, 200);
    await save({ helperUrl: url, helperToken: token });
    await pingHelper();
  };

  for (const input of [helperUrl, helperToken]) {
    input.addEventListener('blur', commitHelper);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      }
    });
  }

  helperTest.addEventListener('click', async () => {
    const original = helperTest.textContent;
    helperTest.disabled = true;
    helperTest.textContent = '检测中…';
    try {
      await commitHelper();
    } finally {
      helperTest.disabled = false;
      helperTest.textContent = original;
    }
  });

  const chooseFolderBtn = $('chooseFolder');
  chooseFolderBtn.addEventListener('click', async () => {
    if (chooseFolderBtn.disabled || choosingFolder) return;
    choosingFolder = true;
    const originalLabel = chooseFolderBtn.textContent;
    chooseFolderBtn.disabled = true;
    chooseFolderBtn.textContent = '等待选择…';
    setRootMessage('请在弹出的系统文件夹选择框中选择；若扩展弹窗已关闭，选完后重新打开即可看到新保存根目录。');
    let result = null;
    try {
      result = await chrome.runtime.sendMessage({ type: 'XPC_HELPER_CHOOSE_FOLDER' });
    } catch (err) {
      result = { ok: false, error: (err && err.message) || '后台无响应' };
    }
    choosingFolder = false;
    chooseFolderBtn.textContent = originalLabel;
    if (result && result.ok && result.cancelled) {
      setRootMessage('已取消选择，保存根目录未改变。');
    } else if (result && result.ok) {
      if (result.downloadRoot) showHelperRoot(result.downloadRoot, true);
      setRootMessage('保存根目录已更新；之后的收藏会写入新目录。', 'ok');
    } else {
      setRootMessage((result && result.error) || '选择保存根目录失败', 'err');
    }
    await pingHelper();
    chooseFolderBtn.disabled = !helperConnected;
  });

  $('openX').addEventListener('click', async () => {
    try {
      await chrome.tabs.create({ url: 'https://x.com/home' });
      window.close();
    } catch {
      statusEl.textContent = '无法打开 X，请手动访问 x.com';
    }
  });

  pingHelper();
}

init();
