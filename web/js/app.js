(function () {
  const STORAGE_SETTINGS = 'mediadrop_settings_v1';
  const STORAGE_HISTORY = 'mediadrop_history_v1';
  const STORAGE_LAST_AUTO = 'mediadrop_last_auto_url_v1';
  let isBusy = false;
  let statusTimer = null;
  let toastTimer = null;
  let nativeInfo = { platform: 'web', shellVersion: '' };

  const els = {
    envBadge: document.getElementById('envBadge'),
    bundleVersion: document.getElementById('bundleVersion'),
    urlInput: document.getElementById('urlInput'),
    pasteBtn: document.getElementById('pasteBtn'),
    parseBtn: document.getElementById('parseBtn'),
    statusBar: document.getElementById('statusBar'),
    toast: document.getElementById('toast'),
    resultSection: document.getElementById('resultSection'),
    resultPlatform: document.getElementById('resultPlatform'),
    resultAuthor: document.getElementById('resultAuthor'),
    resultTitle: document.getElementById('resultTitle'),
    mediaList: document.getElementById('mediaList'),
    historyList: document.getElementById('historyList'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
    // 设置弹窗
    openSettingsBtn: document.getElementById('openSettingsBtn'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    settingsBackdrop: document.getElementById('settingsBackdrop'),
    settingsModal: document.getElementById('settingsModal'),
    updateUrlInput: document.getElementById('updateUrlInput'),
    syncUpdateBtn: document.getElementById('syncUpdateBtn'),
    openLiveBtn: document.getElementById('openLiveBtn'),
    resetBuiltinBtn: document.getElementById('resetBuiltinBtn'),
    updateStatus: document.getElementById('updateStatus'),
    igCookieInput: document.getElementById('igCookieInput'),
    xCookieInput: document.getElementById('xCookieInput'),
    tiktokCookieInput: document.getElementById('tiktokCookieInput'),
    autoSaveToggle: document.getElementById('autoSaveToggle'),
    loginIgBtn: document.getElementById('loginIgBtn'),
    importIgCookieBtn: document.getElementById('importIgCookieBtn'),
    loginXBtn: document.getElementById('loginXBtn'),
    importXCookieBtn: document.getElementById('importXCookieBtn'),
    loginTiktokBtn: document.getElementById('loginTiktokBtn'),
    importTiktokCookieBtn: document.getElementById('importTiktokCookieBtn'),
    saveSettingsBtn: document.getElementById('saveSettingsBtn'),
    // 预览弹窗
    playerModal: document.getElementById('playerModal'),
    playerBackdrop: document.getElementById('playerBackdrop'),
    closePlayerBtn: document.getElementById('closePlayerBtn'),
    playerTitle: document.getElementById('playerTitle'),
    previewVideo: document.getElementById('previewVideo'),
    previewImage: document.getElementById('previewImage'),
  };

  function loadSettings() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function saveSettings(data) {
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(data));
  }

  function loadHistory() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_HISTORY) || '[]') || [];
    } catch (_) {
      return [];
    }
  }

  function pushHistory(result, inputUrl) {
    const list = loadHistory().filter((item) => item.inputUrl !== inputUrl);
    list.unshift({
      inputUrl,
      platform: result.platform,
      platformLabel: result.platformLabel,
      author: result.author,
      title: result.title,
      count: result.media.length,
      time: Date.now(),
    });
    localStorage.setItem(STORAGE_HISTORY, JSON.stringify(list.slice(0, 20)));
    renderHistory();
  }

  function showToast(text, duration) {
    if (!els.toast || !text) return;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    els.toast.textContent = text;
    els.toast.classList.remove('hidden');
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
      toastTimer = null;
    }, duration || 2000);
  }

  function setStatus(text, type) {
    if (statusTimer) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    if (!text) {
      els.statusBar.classList.add('hidden');
      return;
    }
    els.statusBar.textContent = text;
    els.statusBar.className = 'status-bar' + (type ? ' ' + type : '');
    if (type === 'ok') {
      statusTimer = setTimeout(() => {
        els.statusBar.classList.add('hidden');
        statusTimer = null;
      }, 2200);
    }
  }

  function formatTime(ts) {
    const d = new Date(ts);
    const pad = (n) => (n < 10 ? '0' + n : String(n));
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function renderHistory() {
    const list = loadHistory();
    els.historyList.innerHTML = '';
    if (!list.length) {
      const tip = document.createElement('div');
      tip.className = 'empty-cell';
      tip.textContent = '暂无记录';
      els.historyList.appendChild(tip);
      return;
    }
    list.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'history-item';

      const info = document.createElement('div');
      info.className = 'history-text';

      const title = document.createElement('div');
      title.className = 'history-title';
      title.textContent = item.title || item.inputUrl;

      const sub = document.createElement('div');
      sub.className = 'history-sub';
      sub.textContent = [item.platformLabel, item.author, item.count + ' 个媒体', formatTime(item.time)]
        .filter(Boolean)
        .join(' · ');

      info.appendChild(title);
      info.appendChild(sub);

      const btn = document.createElement('button');
      btn.className = 'text-btn';
      btn.type = 'button';
      btn.textContent = '解析';
      btn.addEventListener('click', () => {
        els.urlInput.value = item.inputUrl;
        handleParse();
      });

      row.appendChild(info);
      row.appendChild(btn);
      els.historyList.appendChild(row);
    });
  }

  function openPreview(item) {
    els.playerTitle.textContent = item.label || '预览';
    if (item.type === 'image') {
      els.previewVideo.pause();
      els.previewVideo.classList.add('hidden');
      els.previewImage.src = item.url;
      els.previewImage.classList.remove('hidden');
    } else {
      els.previewImage.classList.add('hidden');
      els.previewVideo.src = item.url;
      els.previewVideo.classList.remove('hidden');
      els.previewVideo.play().catch(() => {});
    }
    els.playerModal.classList.remove('hidden');
  }

  function closePreview() {
    els.previewVideo.pause();
    els.previewVideo.removeAttribute('src');
    els.previewImage.removeAttribute('src');
    els.playerModal.classList.add('hidden');
  }

  function renderResult(result) {
    els.resultPlatform.textContent = result.platformLabel;
    els.resultPlatform.className = 'section-label';
    els.resultAuthor.textContent = result.author || '';
    els.resultTitle.textContent = result.title || '';
    els.mediaList.innerHTML = '';

    result.media.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'media-item';

      if (item.thumb) {
        const img = document.createElement('img');
        img.className = 'media-thumb';
        img.src = item.thumb;
        img.alt = item.label || '';
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => img.remove();
        card.appendChild(img);
      }

      const info = document.createElement('div');
      info.className = 'media-info';

      const label = document.createElement('div');
      label.className = 'media-label';
      label.textContent = item.label || (item.type === 'image' ? '原图' : '无水印视频');

      const meta = document.createElement('div');
      meta.className = 'media-meta';
      meta.textContent = item.meta || '';

      const actions = document.createElement('div');
      actions.className = 'media-actions';

      const dlBtn = document.createElement('button');
      dlBtn.className = 'btn btn-primary btn-sm';
      dlBtn.type = 'button';
      dlBtn.textContent = item.type === 'image' ? '保存' : '保存';
      dlBtn.addEventListener('click', async () => {
        dlBtn.disabled = true;
        const old = dlBtn.textContent;
        dlBtn.textContent = '保存中...';
        try {
          await window.NativeBridge.saveMedia(item.url, item.filename, item.type, item.headers);
          setStatus('', '');
          showToast(item.type === 'image' ? '已保存图片到相册' : '已保存到相册');
        } catch (err) {
          setStatus(err.message || '下载失败', 'err');
        } finally {
          dlBtn.disabled = false;
          dlBtn.textContent = old;
        }
      });

      const previewBtn = document.createElement('button');
      previewBtn.className = 'btn btn-secondary btn-sm';
      previewBtn.type = 'button';
      previewBtn.textContent = '预览';
      previewBtn.addEventListener('click', () => openPreview(item));

      const copyBtn = document.createElement('button');
      copyBtn.className = 'btn btn-secondary btn-sm';
      copyBtn.type = 'button';
      copyBtn.textContent = '复制直链';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.url);
          setStatus('直链已复制到剪贴板', 'ok');
        } catch (_) {
          setStatus('复制失败，请手动长按链接', 'warn');
        }
      });

      actions.appendChild(dlBtn);
      actions.appendChild(previewBtn);
      actions.appendChild(copyBtn);

      info.appendChild(label);
      info.appendChild(meta);
      info.appendChild(actions);
      card.appendChild(info);
      els.mediaList.appendChild(card);
    });

    els.resultSection.classList.remove('hidden');
  }

  async function autoSaveMediaItems(result) {
    if (!result || !Array.isArray(result.media) || !result.media.length) return;
    const videos = result.media.filter((m) => m.type === 'video');
    const targets = videos.length ? [videos[0]] : result.media.slice(0, 9);
    const saved = [];
    for (let i = 0; i < targets.length; i++) {
      const item = targets[i];
      setStatus(
        '[' + result.platformLabel + '] 正在自动保存 (' + (i + 1) + '/' + targets.length + ')：' + (item.label || ''),
        ''
      );
      await window.NativeBridge.saveMedia(item.url, item.filename, item.type, item.headers);
      saved.push(item.filename);
    }
      setStatus('', '');
      showToast(saved.length > 1 ? '已自动保存 ' + saved.length + ' 个到相册' : '已自动保存到相册');
  }

  async function handleParse(options) {
    options = options || {};
    const autoSave = !!options.autoSave;
    const raw = (els.urlInput.value || '').trim();
    if (!raw) {
      setStatus('请先粘贴 X / Instagram / TikTok 链接', 'warn');
      return;
    }
    if (isBusy) return;
    isBusy = true;
    const settings = loadSettings();
    els.parseBtn.disabled = true;
    els.pasteBtn.disabled = true;
    setStatus('正在解析...', '');
    try {
      const result = await window.MediaParsers.parseAny(raw, settings);
      renderResult(result);
      const cleanUrl = window.MediaParsers.extractUrl(raw) || raw;
      pushHistory(result, cleanUrl);
      if (autoSave) {
        await autoSaveMediaItems(result);
      } else {
        setStatus('', '');
      }
    } catch (err) {
      setStatus(err.message || '解析失败', 'err');
    } finally {
      isBusy = false;
      els.parseBtn.disabled = false;
      els.pasteBtn.disabled = false;
    }
  }

  async function checkClipboardAndAutoDownload() {
    if (isBusy) return;
    const settings = loadSettings();
    if (settings.autoSave === false) return;
    try {
      const text = await window.NativeBridge.readClipboard();
      if (!text || !text.trim()) return;
      const url = window.MediaParsers.extractUrl(text);
      if (!url) return;
      const plat = window.MediaParsers.detectPlatform(url);
      if (plat === 'unknown') return;
      const lastAuto = localStorage.getItem(STORAGE_LAST_AUTO) || '';
      if (lastAuto === url) return;
      localStorage.setItem(STORAGE_LAST_AUTO, url);
      els.urlInput.value = url;
      await handleParse({ autoSave: true });
    } catch (_) {}
  }

  window.__onAppResume = function () {
    setTimeout(checkClipboardAndAutoDownload, 350);
  };

  function cookieDomainMatches(domain, platform) {
    if (!domain) return true;
    const d = String(domain).toLowerCase();
    if (platform === 'x') return d.includes('x.com') || d.includes('twitter.com');
    if (platform === 'instagram') return d.includes('instagram.com');
    if (platform === 'tiktok') return d.includes('tiktok.com');
    return true;
  }

  function joinCookieMap(map) {
    const out = [];
    map.forEach((v, k) => {
      if (k && v !== undefined && v !== null) out.push(k + '=' + v);
    });
    return out.join('; ');
  }

  function appendCookiePairs(str, map) {
    if (!str) return;
    const clean = String(str).replace(/^\s*cookie\s*:\s*/i, '').trim();
    const parts = clean.split(/[;\r\n]+/);
    for (const p of parts) {
      const idx = p.indexOf('=');
      if (idx <= 0) continue;
      const k = p.slice(0, idx).trim();
      const v = p.slice(idx + 1).trim();
      if (/^[A-Za-z0-9._-]+$/.test(k) && v !== '') {
        map.set(k, v);
      }
    }
  }

  function normalizeCookieInput(raw, platform) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const map = new Map();

    // 1. Cookie-Editor JSON 格式 ([{name, value, domain}] 或 {cookies: [...]})
    if (text.startsWith('[') || text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed && parsed.cookies) ? parsed.cookies : null;
        if (list) {
          for (const item of list) {
            if (!item || !item.name || item.value === undefined) continue;
            if (!cookieDomainMatches(item.domain, platform)) continue;
            map.set(String(item.name).trim(), String(item.value).trim());
          }
          if (map.size) return joinCookieMap(map);
        }
      } catch (_) {}
    }

    // 2. Copy as cURL (bash / cmd / PowerShell)
    if (/\bcurl\b/i.test(text)) {
      const normalized = (text.includes('^"')
        ? text.replace(/\^\r?\n/g, ' ').replace(/\^"/g, '"').replace(/\^%/g, '%').replace(/\^\^/g, '^')
        : text.replace(/\\\r?\n/g, ' '));
      const hdrRe = /-H\s+(?:'([^']*)'|"((?:\\.|[^"\\])*)")/gi;
      let m;
      while ((m = hdrRe.exec(normalized)) !== null) {
        const val = (m[1] !== undefined ? m[1] : m[2].replace(/\\"/g, '"')).trim();
        if (/^cookie\s*:/i.test(val)) {
          appendCookiePairs(val, map);
        } else if (platform === 'x' && /^x-csrf-token\s*:/i.test(val) && !map.has('ct0')) {
          const csrf = val.slice(val.indexOf(':') + 1).trim();
          if (csrf) map.set('ct0', csrf);
        }
      }
      const bRe = /(?:-b|--cookie)\s+(?:'([^']*)'|"((?:\\.|[^"\\])*)")/gi;
      while ((m = bRe.exec(normalized)) !== null) {
        const val = m[1] !== undefined ? m[1] : m[2].replace(/\\"/g, '"');
        appendCookiePairs(val, map);
      }
      if (!map.size) {
        const psMatch = normalized.match(/["']cookie["']\s*=\s*["']([^"']+)["']/i);
        if (psMatch) appendCookiePairs(psMatch[1], map);
      }
      if (map.size) return joinCookieMap(map);
    }

    // 3. Netscape cookies.txt (支持 #HttpOnly_ 前缀)
    if (text.includes('\t')) {
      const lines = text.split(/\r?\n/);
      let foundNetscape = false;
      for (const rawLine of lines) {
        let line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('#HttpOnly_')) {
          line = line.slice('#HttpOnly_'.length);
        } else if (line.startsWith('#')) {
          continue;
        }
        const cols = line.split('\t');
        if (cols.length >= 7) {
          foundNetscape = true;
          if (!cookieDomainMatches(cols[0], platform)) continue;
          const k = cols[5].trim();
          const v = cols[6].trim();
          if (k && v !== '') map.set(k, v);
        }
      }
      if (foundNetscape && map.size) return joinCookieMap(map);
    }

    // 4. 原始请求头 Cookie: ... 或 key=value; key2=value2
    const headerLines = text.split(/\r?\n/);
    const cookieLine = headerLines.find((l) => /^\s*cookie\s*:/i.test(l));
    if (cookieLine) {
      appendCookiePairs(cookieLine, map);
    } else {
      appendCookiePairs(text, map);
    }
    return map.size ? joinCookieMap(map) : text;
  }

  function hasTiktokSessionCookie(cookie) {
    return (
      !!cookie &&
      (cookie.includes('sessionid=') ||
        cookie.includes('sessionid_ss=') ||
        cookie.includes('sid_tt=') ||
        cookie.includes('sid_guard='))
    );
  }

  function validatePlatformCookieMessage(platform, cookie) {
    if (!cookie) return { ok: false, msg: '未识别到有效 Cookie，请检查剪贴板内容' };
    if (platform === 'instagram') {
      if (!cookie.includes('sessionid=')) {
        return { ok: false, msg: '未检测到 sessionid（请从 Network/Cookie-Editor 复制完整 HttpOnly Cookie）' };
      }
      return { ok: true, msg: '已导入 Instagram Cookie（含 sessionid）' };
    }
    if (platform === 'tiktok') {
      if (!hasTiktokSessionCookie(cookie)) {
        return { ok: false, msg: '未检测到 sessionid / sid_tt（请从 Network/Cookie-Editor 复制完整 HttpOnly Cookie）' };
      }
      return { ok: true, msg: '已导入 TikTok Cookie（含登录态）' };
    }
    const hasAuth = cookie.includes('auth_token=');
    const hasCt0 = cookie.includes('ct0=');
    if (!hasAuth) {
      return { ok: false, msg: '未检测到 auth_token（请从 Network/Cookie-Editor 复制完整 HttpOnly Cookie）' };
    }
    if (!hasCt0) {
      return { ok: false, msg: '检测到 auth_token 但缺少 ct0，请粘贴完整 Cookie 或 cURL 后再试' };
    }
    return { ok: true, msg: '已导入 X Cookie（含 auth_token + ct0）' };
  }

  async function importCookieFromClipboard(platform) {
    try {
      const raw = await window.NativeBridge.readClipboard();
      if (!raw || !raw.trim()) {
        setStatus('剪贴板为空', 'warn');
        showToast('剪贴板为空');
        return;
      }
      const normalized = normalizeCookieInput(raw, platform);
      const inputEl =
        platform === 'instagram'
          ? els.igCookieInput
          : platform === 'tiktok'
          ? els.tiktokCookieInput
          : els.xCookieInput;
      if (inputEl) inputEl.value = normalized;
      const check = validatePlatformCookieMessage(platform, normalized);
      if (!check.ok) {
        setStatus(check.msg, 'warn');
        showToast(check.msg, 2800);
        return;
      }
      const s = loadSettings();
      if (platform === 'instagram') s.igCookie = normalized;
      else if (platform === 'tiktok') s.tiktokCookie = normalized;
      else s.xCookie = normalized;
      saveSettings(s);
      setStatus(check.msg, 'ok');
      showToast(check.msg, 2400);
    } catch (err) {
      setStatus('读取剪贴板失败：' + (err.message || err), 'warn');
    }
  }

  window.__onPlatformCookie = function (plat, cookie) {
    if (!cookie) {
      setStatus(
        plat === 'instagram'
          ? '尚未检测到 Instagram 登录态（缺少 sessionid），请先在弹窗网页中完成登录后再点保存'
          : plat === 'x'
          ? '尚未检测到 X 登录态（缺少 auth_token / ct0），请先在弹窗网页中完成登录后再点保存'
          : plat === 'tiktok'
          ? '尚未检测到 TikTok 登录态（缺少 sessionid / sid_tt），请先在弹窗网页中完成登录后再点保存'
          : '尚未检测到有效登录 Cookie',
        'warn'
      );
      return;
    }
    const s = loadSettings();
    if (plat === 'instagram') {
      if (!cookie.includes('sessionid=')) {
        setStatus('尚未检测到 Instagram 登录态（缺少 sessionid），请先在网页中完成登录', 'warn');
        return;
      }
      s.igCookie = cookie;
      if (els.igCookieInput) els.igCookieInput.value = cookie;
      setStatus('已自动获取并保存 Instagram 官方 Cookie（仅存本机）', 'ok');
    } else if (plat === 'x') {
      if (!cookie.includes('auth_token=') || !cookie.includes('ct0=')) {
        setStatus('尚未检测到完整 X 登录态（缺少 auth_token / ct0），请先在网页中完成登录', 'warn');
        return;
      }
      s.xCookie = cookie;
      if (els.xCookieInput) els.xCookieInput.value = cookie;
      setStatus('已自动获取并保存 X 官方 Cookie（仅存本机）', 'ok');
    } else if (plat === 'tiktok') {
      if (!hasTiktokSessionCookie(cookie)) {
        setStatus('尚未检测到 TikTok 登录态（缺少 sessionid / sid_tt），请先在网页中完成登录', 'warn');
        showToast('未检测到 TikTok 登录态', 2400);
        return;
      }
      s.tiktokCookie = cookie;
      if (els.tiktokCookieInput) els.tiktokCookieInput.value = cookie;
      setStatus('已自动获取并保存 TikTok 官方 Cookie（仅存本机）', 'ok');
      showToast('已保存 TikTok Cookie', 2200);
    }
    saveSettings(s);
  };

  async function handlePaste() {
    try {
      const text = await window.NativeBridge.readClipboard();
      if (!text || !text.trim()) {
        setStatus('剪贴板为空', 'warn');
        return;
      }
      els.urlInput.value = text.trim();
      const s = loadSettings();
      await handleParse({ autoSave: s.autoSave !== false });
    } catch (err) {
      setStatus('读取剪贴板失败：' + err.message, 'warn');
    }
  }

  function openSettings() {
    const s = loadSettings();
    els.updateUrlInput.value = s.updateUrl || '';
    els.igCookieInput.value = s.igCookie || '';
    els.xCookieInput.value = s.xCookie || '';
    if (els.tiktokCookieInput) els.tiktokCookieInput.value = s.tiktokCookie || '';
    if (els.autoSaveToggle) els.autoSaveToggle.checked = s.autoSave !== false;
    els.updateStatus.textContent = '';
    els.settingsModal.classList.remove('hidden');
  }

  function closeSettings() {
    els.settingsModal.classList.add('hidden');
  }

  function isVersionOlder(current, minVer) {
    if (!current) return false;
    const a = String(current).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    const b = String(minVer).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const av = a[i] || 0;
      const bv = b[i] || 0;
      if (av < bv) return true;
      if (av > bv) return false;
    }
    return false;
  }

  async function initInfo() {
    try {
      const info = await window.NativeBridge.getInfo();
      if (info && typeof info === 'object') {
        nativeInfo = info;
      }
      const map = { android: 'Android', ios: 'iOS', web: 'Web' };
      els.envBadge.textContent = map[info.platform] || info.platform;
      els.bundleVersion.textContent =
        (info.source === 'hotupdate' ? '热更新版 ' : info.source === 'live' ? '实时调试 ' : '内置版本 ') +
        (info.bundleVersion || 'v1.0.0');
    } catch (_) {}
  }

  // 事件绑定
  els.parseBtn.addEventListener('click', handleParse);
  els.pasteBtn.addEventListener('click', handlePaste);
  els.clearHistoryBtn.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_HISTORY);
    renderHistory();
  });

  els.openSettingsBtn.addEventListener('click', openSettings);
  els.closeSettingsBtn.addEventListener('click', closeSettings);
  els.settingsBackdrop.addEventListener('click', closeSettings);

  els.closePlayerBtn.addEventListener('click', closePreview);
  els.playerBackdrop.addEventListener('click', closePreview);

  els.saveSettingsBtn.addEventListener('click', () => {
    const s = loadSettings();
    s.updateUrl = (els.updateUrlInput.value || '').trim();
    const rawIg = (els.igCookieInput.value || '').trim();
    const rawX = (els.xCookieInput.value || '').trim();
    const rawTt = els.tiktokCookieInput ? (els.tiktokCookieInput.value || '').trim() : '';
    s.igCookie = rawIg ? normalizeCookieInput(rawIg, 'instagram') : '';
    s.xCookie = rawX ? normalizeCookieInput(rawX, 'x') : '';
    s.tiktokCookie = rawTt ? normalizeCookieInput(rawTt, 'tiktok') : '';
    els.igCookieInput.value = s.igCookie;
    els.xCookieInput.value = s.xCookie;
    if (els.tiktokCookieInput) els.tiktokCookieInput.value = s.tiktokCookie;
    s.autoSave = els.autoSaveToggle ? els.autoSaveToggle.checked : true;
    saveSettings(s);
    closeSettings();
    if (s.xCookie && (!s.xCookie.includes('auth_token=') || !s.xCookie.includes('ct0='))) {
      setStatus('已保存，但 X Cookie 缺少 auth_token 或 ct0（请求可能仍走免登）', 'warn');
      showToast('X Cookie 不完整', 2400);
      return;
    }
    if (s.igCookie && !s.igCookie.includes('sessionid=')) {
      setStatus('已保存，但 Instagram Cookie 缺少 sessionid', 'warn');
      showToast('IG Cookie 不完整', 2400);
      return;
    }
    if (s.tiktokCookie && !hasTiktokSessionCookie(s.tiktokCookie)) {
      setStatus('已保存，但 TikTok Cookie 缺少 sessionid / sid_tt', 'warn');
      showToast('TikTok Cookie 不完整', 2400);
      return;
    }
    setStatus('', '');
    showToast('已保存');
  });

  if (els.importIgCookieBtn) {
    els.importIgCookieBtn.addEventListener('click', () => importCookieFromClipboard('instagram'));
  }

  if (els.importXCookieBtn) {
    els.importXCookieBtn.addEventListener('click', () => importCookieFromClipboard('x'));
  }

  if (els.importTiktokCookieBtn) {
    els.importTiktokCookieBtn.addEventListener('click', () => importCookieFromClipboard('tiktok'));
  }

  if (els.loginIgBtn) {
    els.loginIgBtn.addEventListener('click', async () => {
      try {
        closeSettings();
        setStatus('正在打开 Instagram 官方登录页，登录完成后返回即可自动保存 Cookie...', '');
        await window.NativeBridge.openPlatformLogin('instagram');
      } catch (err) {
        const msg = err.message || '打开登录页失败';
        setStatus(msg, 'err');
        showToast(msg, 2600);
      }
    });
  }

  if (els.loginXBtn) {
    els.loginXBtn.addEventListener('click', async () => {
      try {
        closeSettings();
        setStatus('正在打开 X 官方登录页，登录完成后返回即可自动保存 Cookie...', '');
        await window.NativeBridge.openPlatformLogin('x');
      } catch (err) {
        const msg = err.message || '打开登录页失败';
        setStatus(msg, 'err');
        showToast(msg, 2600);
      }
    });
  }

  if (els.loginTiktokBtn) {
    els.loginTiktokBtn.addEventListener('click', async () => {
      if (nativeInfo.platform === 'ios' && isVersionOlder(nativeInfo.shellVersion, '1.3.13')) {
        const msg =
          '当前 iOS 壳版本 (' +
          (nativeInfo.shellVersion || '旧版') +
          ') 暂不支持应用内登录 TikTok，请先用「从剪贴板导入 Cookie」，或重新编译安装新版 .ipa';
        setStatus(msg, 'warn');
        showToast('旧版 iOS 壳不支持内登 TikTok，请改用剪贴板导入或重装 .ipa', 3200);
        return;
      }
      try {
        closeSettings();
        setStatus('正在打开 TikTok 官方登录页，登录完成后返回即可自动保存 Cookie...', '');
        await window.NativeBridge.openPlatformLogin('tiktok');
      } catch (err) {
        const msg = err.message || '打开登录页失败';
        setStatus(msg, 'err');
        showToast(msg, 2600);
      }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      setTimeout(checkClipboardAndAutoDownload, 350);
    }
  });

  els.syncUpdateBtn.addEventListener('click', async () => {
    const url = (els.updateUrlInput.value || '').trim();
    if (!url) {
      els.updateStatus.textContent = '请先填写热更新源地址（例如 http://192.168.1.10:8787）';
      return;
    }
    const s = loadSettings();
    s.updateUrl = url;
    saveSettings(s);
    els.updateStatus.textContent = '正在拉取并校验热更新包...';
    try {
      const res = await window.NativeBridge.applyHotUpdate(url);
      els.updateStatus.textContent = (res && res.message) || '热更新成功，正在重载...';
    } catch (err) {
      els.updateStatus.textContent = '热更新失败：' + err.message;
    }
  });

  els.openLiveBtn.addEventListener('click', async () => {
    const url = (els.updateUrlInput.value || '').trim();
    if (!url) {
      els.updateStatus.textContent = '请先填写局域网调试地址';
      return;
    }
    const s = loadSettings();
    s.updateUrl = url;
    saveSettings(s);
    try {
      await window.NativeBridge.openLiveUrl(url);
    } catch (err) {
      els.updateStatus.textContent = '打开失败：' + err.message;
    }
  });

  els.resetBuiltinBtn.addEventListener('click', async () => {
    els.updateStatus.textContent = '正在恢复内置版本...';
    try {
      await window.NativeBridge.resetBuiltin();
    } catch (err) {
      els.updateStatus.textContent = '恢复失败：' + err.message;
    }
  });

  initInfo();
  renderHistory();
  // 自动清理之前版本误存的无有效登录态脏 Cookie
  (function cleanupInvalidCookies() {
    const s = loadSettings();
    let changed = false;
    if (s.igCookie && !s.igCookie.includes('sessionid=')) {
      s.igCookie = '';
      changed = true;
    }
    if (s.xCookie && !s.xCookie.includes('auth_token=')) {
      s.xCookie = '';
      changed = true;
    }
    if (s.tiktokCookie && !hasTiktokSessionCookie(s.tiktokCookie)) {
      s.tiktokCookie = '';
      changed = true;
    }
    if (changed) saveSettings(s);
  })();
  setTimeout(checkClipboardAndAutoDownload, 500);
})();
