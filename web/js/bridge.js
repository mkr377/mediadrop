/**
 * 统一原生桥接层：兼容 Android WebView、iOS WKWebView、普通浏览器调试模式
 * 约定：只要原生壳实现这些稳定 API，后续修改解析逻辑与 UI 均只需改 web/ 目录！
 */
(function (global) {
  const callbacks = new Map();
  let seq = 1;

  function makeId() {
    return 'cb_' + Date.now() + '_' + seq++;
  }

  global.__nativeCallback = function (id, ok, payload) {
    const entry = callbacks.get(id);
    if (!entry) return;
    callbacks.delete(id);
    if (ok) {
      entry.resolve(payload);
    } else {
      entry.reject(new Error(typeof payload === 'string' ? payload : (payload && payload.message) || '原生调用失败'));
    }
  };

  function detectPlatform() {
    if (global.AndroidBridge) return 'android';
    if (global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.MediaDropBridge) return 'ios';
    return 'web';
  }

  const platform = detectPlatform();

  function callNative(action, params) {
    const id = makeId();
    return new Promise((resolve, reject) => {
      callbacks.set(id, { resolve, reject });
      const msg = JSON.stringify({ id, action, params: params || {} });
      try {
        if (platform === 'android') {
          global.AndroidBridge.postMessage(msg);
        } else if (platform === 'ios') {
          global.webkit.messageHandlers.MediaDropBridge.postMessage(msg);
        } else {
          callbacks.delete(id);
          reject(new Error('当前为浏览器环境'));
        }
      } catch (err) {
        callbacks.delete(id);
        reject(err);
      }
    });
  }

  async function httpFetch(url, options) {
    options = options || {};
    const method = (options.method || 'GET').toUpperCase();
    const headers = options.headers || {};
    const body = options.body || '';
    const followRedirects = options.followRedirects !== false;

    if (platform === 'android' || platform === 'ios') {
      const res = await callNative('httpFetch', { url, method, headers, body, followRedirects });
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        text: res.body || '',
        url: res.url || url,
        setCookie: res.setCookie || '',
        location: res.location || '',
      };
    }

    const resp = await fetch(url, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
    });
    const text = await resp.text();
    return { ok: resp.ok, status: resp.status, text, url: resp.url || url, setCookie: '', location: '' };
  }

  async function resolveUrl(url, headers) {
    if (platform === 'android' || platform === 'ios') {
      const res = await callNative('resolveUrl', { url, headers: headers || {} });
      return (res && res.url) || url;
    }
    return url;
  }

  async function readClipboard() {
    if (platform === 'android' || platform === 'ios') {
      const res = await callNative('readClipboard', {});
      return (res && res.text) || '';
    }
    if (navigator.clipboard && navigator.clipboard.readText) {
      return await navigator.clipboard.readText();
    }
    return '';
  }

  async function saveMedia(url, filename, mediaType, headers) {
    if (platform === 'android' || platform === 'ios') {
      return await callNative('saveMedia', {
        url,
        filename,
        mediaType: mediaType || 'video',
        headers: headers || {},
      });
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'media.mp4';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { message: '已触发浏览器下载（若直接播放，可长按或右键另存为）' };
  }

  async function applyHotUpdate(baseUrl) {
    if (platform === 'android' || platform === 'ios') {
      return await callNative('applyHotUpdate', { baseUrl });
    }
    throw new Error('热更新仅在 Android / iOS 原生壳 App 中可用');
  }

  async function openLiveUrl(url) {
    if (platform === 'android' || platform === 'ios') {
      return await callNative('openLiveUrl', { url });
    }
    global.location.href = url;
    return { ok: true };
  }

  async function resetBuiltin() {
    if (platform === 'android' || platform === 'ios') {
      return await callNative('resetBuiltin', {});
    }
    throw new Error('仅在原生壳 App 中可用');
  }

  async function getInfo() {
    if (platform === 'android' || platform === 'ios') {
      return await callNative('getInfo', {});
    }
    return { platform: 'web', shellVersion: '1.0.0', bundleVersion: 'builtin-1.0.0', source: 'web' };
  }

  async function openPlatformLogin(target) {
    if (platform === 'android' || platform === 'ios') {
      return await callNative('openPlatformLogin', { platform: target || 'instagram' });
    }
    throw new Error('内置官方登录仅在 Android / iOS 原生壳 App 中可用');
  }

  global.NativeBridge = {
    platform,
    httpFetch,
    resolveUrl,
    readClipboard,
    saveMedia,
    applyHotUpdate,
    openLiveUrl,
    resetBuiltin,
    openPlatformLogin,
    getInfo,
  };
})(window);
