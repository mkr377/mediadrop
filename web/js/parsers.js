/**
 * 纯官方直连解析引擎（零第三方中转 API！）
 * 参考 douyin-downloader-android 思路：由 App 直接请求官方网页 / 官方只读接口提取无水印直链。
 *
 * 支持平台：
 *  1. TikTok    - 官方短链还原 -> 官方页面 __UNIVERSAL_DATA_FOR_REHYDRATION__ / SIGI_STATE
 *  2. X/Twitter - 官方 Guest Token + 官方 TweetResultByRestId GraphQL (支持可选本机 Cookie)
 *  3. Instagram - 官方 Embed 页 / 帖子页内嵌 JSON / 官方 media info (支持可选本机 Cookie)
 */
(function (global) {
  const DESKTOP_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const IPHONE_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

  // X 官方公开网页端 Bearer Token（非第三方）
  const X_PUBLIC_BEARER =
    'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

  // X 官方 TweetResultByRestId queryId（实测 x-web 最新；若 404 会自动从官方 JS 刷新并缓存）
  const X_QID_CACHE_KEY = 'mediadrop_x_qid_v1';
  const X_DEFAULT_QIDS = ['crh53lQpIWmyLnuFHbQZBA'];

  const URL_RE = /(https?:\/\/[^\s"'<>，。！？、》）】]+)/gi;

  function extractUrl(raw) {
    if (!raw) return '';
    const matches = raw.match(URL_RE);
    if (!matches || !matches.length) return '';
    for (const u of matches) {
      const low = u.toLowerCase();
      if (
        low.includes('x.com') ||
        low.includes('twitter.com') ||
        low.includes('t.co') ||
        low.includes('instagram.com') ||
        low.includes('instagr.am') ||
        low.includes('tiktok.com')
      ) {
        return u.replace(/[.,!?;)]+$/, '');
      }
    }
    return matches[0].replace(/[.,!?;)]+$/, '');
  }

  function detectPlatform(url) {
    const low = (url || '').toLowerCase();
    if (low.includes('x.com') || low.includes('twitter.com') || low.includes('t.co')) return 'x';
    if (low.includes('instagram.com') || low.includes('instagr.am')) return 'instagram';
    if (low.includes('tiktok.com')) return 'tiktok';
    return 'unknown';
  }

  function sanitizeFilename(name, fallback) {
    const clean = String(name || fallback || 'media')
      .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48);
    return clean || fallback || 'media';
  }

  function unescapeJsonStr(str) {
    if (!str) return '';
    return str
      .replace(/\\u0026/gi, '&')
      .replace(/\\u002F/gi, '/')
      .replace(/\\u003C/gi, '<')
      .replace(/\\u003E/gi, '>')
      .replace(/\\\//g, '/')
      .replace(/&amp;/g, '&');
  }

  function formatBitrate(bps) {
    if (!bps || isNaN(bps)) return '';
    if (bps >= 1000000) return (bps / 1000000).toFixed(1) + ' Mbps';
    return Math.round(bps / 1000) + ' kbps';
  }

  function parseCookieValue(cookieStr, key) {
    if (!cookieStr) return '';
    const parts = cookieStr.split(';');
    for (const p of parts) {
      const idx = p.indexOf('=');
      if (idx > 0) {
        const k = p.slice(0, idx).trim();
        if (k === key) return p.slice(idx + 1).trim();
      }
    }
    return '';
  }

  function mergeCookies(setCookieHeader) {
    if (!setCookieHeader) return '';
    const pairs = [];
    const items = setCookieHeader.split(/,(?=\s*[a-zA-Z0-9_\-]+=)/);
    for (const item of items) {
      const first = item.split(';')[0].trim();
      if (first && first.includes('=')) pairs.push(first);
    }
    return pairs.join('; ');
  }

  function mergeCookieStrings() {
    const map = new Map();
    const add = (str) => {
      if (!str) return;
      for (const part of String(str).split(';')) {
        const idx = part.indexOf('=');
        if (idx <= 0) continue;
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (k && v !== '') map.set(k, v);
      }
    };
    for (let i = 0; i < arguments.length; i++) {
      add(arguments[i]);
    }
    const out = [];
    map.forEach((v, k) => out.push(k + '=' + v));
    return out.join('; ');
  }

  // ==================== 1. TikTok 官方直连 ====================
  function extractTikTokId(url) {
    const m = String(url || '').match(/\/(?:video|photo)\/(\d{15,22})/);
    return m ? m[1] : '';
  }

  function buildTikTokCanonicalUrl(url, videoId) {
    const m = String(url || '').match(/\/(@[^/?#]+)\/(video|photo)\/(\d{15,22})/i);
    if (m) {
      return 'https://www.tiktok.com/' + m[1] + '/' + m[2].toLowerCase() + '/' + m[3];
    }
    if (videoId) {
      return 'https://www.tiktok.com/@_/video/' + videoId;
    }
    return url;
  }

  function summarizeTikTokCookieFlags(cookieStr) {
    if (!cookieStr) return 'none';
    const keys = new Set();
    for (const part of String(cookieStr).split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v !== '') keys.add(k);
    }
    const checks = [
      ['sid', 'sessionid'],
      ['ss', 'sessionid_ss'],
      ['tt', 'sid_tt'],
      ['sg', 'sid_guard'],
      ['uid', 'uid_tt'],
      ['cc', 'store-country-code'],
      ['idc', 'store-idc'],
    ];
    const hit = checks.filter(([, name]) => keys.has(name)).map(([tag]) => tag);
    return hit.length ? hit.join(',') : 'other(' + keys.size + ')';
  }

  function filterTikTokCoreCookie(cookieStr) {
    if (!cookieStr) return '';
    const keep = new Set([
      'sessionid',
      'sessionid_ss',
      'sid_tt',
      'sid_guard',
      'uid_tt',
      'uid_tt_ss',
      'sid_ucp_v1',
      'ssid_ucp_v1',
      'cmpl_token',
      'tt_csrf_token',
      'store-idc',
      'store-country-code',
      'store-country-sign',
    ]);
    const out = [];
    for (const part of String(cookieStr).split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (keep.has(k) && v !== '') out.push(k + '=' + v);
    }
    return out.join('; ');
  }

  function extractTikTokMediaFromItem(item, videoId, dlHeaders) {
    const desc = item.desc || 'TikTok 无水印视频';
    const author = (item.author && (item.author.nickname || item.author.uniqueId)) || '';
    const baseName = sanitizeFilename((author ? author + '_' : '') + desc, 'tiktok_' + (item.id || videoId));
    const media = [];

    // 图文帖子 (imagePost)
    if (item.imagePost && Array.isArray(item.imagePost.images) && item.imagePost.images.length) {
      item.imagePost.images.forEach((img, idx) => {
        const imageObj = img.imageURL || img.imageUrl || {};
        const urlList = imageObj.urlList || imageObj.UrlList || [];
        const imgUrl = urlList[0] || '';
        if (imgUrl) {
          media.push({
            type: 'image',
            label: '原图 ' + (idx + 1),
            meta: img.imageWidth && img.imageHeight ? img.imageWidth + '×' + img.imageHeight : '无水印原图',
            url: imgUrl,
            thumb: imgUrl,
            filename: baseName + '_' + (idx + 1) + '.jpg',
            headers: dlHeaders,
          });
        }
      });
    }

    // 视频无水印流 (playAddr / PlayAddrStruct / bitrateInfo)
    const vid = item.video || {};
    const cover = vid.cover || vid.originCover || vid.dynamicCover || '';
    const seen = new Set();

    if (Array.isArray(vid.bitrateInfo) && vid.bitrateInfo.length) {
      const sorted = vid.bitrateInfo
        .slice()
        .sort((a, b) => (b.Bitrate || b.bitrate || 0) - (a.Bitrate || a.bitrate || 0));
      for (const bi of sorted) {
        const playAddrObj = bi.PlayAddr || bi.playAddr || {};
        const urls = Array.isArray(playAddrObj.UrlList)
          ? playAddrObj.UrlList
          : Array.isArray(playAddrObj.urlList)
          ? playAddrObj.urlList
          : [];
        const bestUrl = urls.find((u) => u && u.startsWith('http') && !u.includes('watermark=1')) || urls[0];
        if (!bestUrl || seen.has(bestUrl)) continue;
        seen.add(bestUrl);
        const gear = bi.GearName || bi.gearName || '无水印视频';
        const dataSize = playAddrObj.DataSize || playAddrObj.dataSize || 0;
        const sizeMb = dataSize ? (dataSize / 1048576).toFixed(1) + ' MB' : '';
        const metaParts = [bi.CodecType || bi.codecType || '', formatBitrate(bi.Bitrate || bi.bitrate), sizeMb].filter(Boolean);
        media.push({
          type: 'video',
          label: media.length === 0 ? '最高清无水印 (' + gear + ')' : gear,
          meta: metaParts.join(' · ') || 'TikTok 官方无水印流',
          url: bestUrl,
          thumb: cover,
          filename: baseName + '.mp4',
          headers: dlHeaders,
        });
        if (media.filter((m) => m.type === 'video').length >= 3) break;
      }
    }

    const rawPlayAddr =
      typeof vid.playAddr === 'string'
        ? vid.playAddr
        : (vid.playAddr && (vid.playAddr.UrlList || vid.playAddr.urlList || [])[0]) ||
          (vid.PlayAddrStruct && (vid.PlayAddrStruct.UrlList || vid.PlayAddrStruct.urlList || [])[0]) ||
          '';
    if (rawPlayAddr && !seen.has(rawPlayAddr)) {
      seen.add(rawPlayAddr);
      media.unshift({
        type: 'video',
        label: '默认无水印 MP4',
        meta: (vid.width && vid.height ? vid.width + '×' + vid.height + ' · ' : '') + (vid.duration ? vid.duration + 's' : '官方 playAddr'),
        url: rawPlayAddr,
        thumb: cover,
        filename: baseName + '.mp4',
        headers: dlHeaders,
      });
    }

    return { desc, author, media };
  }

  async function parseTikTok(inputUrl, config) {
    let targetUrl = inputUrl;
    if (!extractTikTokId(targetUrl)) {
      targetUrl = await global.NativeBridge.resolveUrl(targetUrl, { 'User-Agent': IPHONE_UA });
    }
    const videoId = extractTikTokId(targetUrl);
    const tiktokCookie = ((config && config.tiktokCookie) || '').replace(/[\r\n]+/g, ' ').trim();
    const hasTiktokSession =
      tiktokCookie.includes('sessionid=') ||
      tiktokCookie.includes('sessionid_ss=') ||
      tiktokCookie.includes('sid_tt=') ||
      tiktokCookie.includes('sid_guard=');
    const coreCookie = hasTiktokSession ? filterTikTokCoreCookie(tiktokCookie) : '';

    const primaryUrl = buildTikTokCanonicalUrl(targetUrl, videoId);
    const fallbackUrl = videoId ? 'https://www.tiktok.com/@_/video/' + videoId : targetUrl;

    // 构造请求计划：有登录态时先试精简核心 Cookie（避免手机 WebView 附加 Cookie 与桌面 UA 冲突），再试完整 Cookie，最后匿名兜底保证公开视频可用
    const attempts = [];
    if (hasTiktokSession) {
      if (coreCookie) {
        attempts.push({ tag: 'core', url: primaryUrl, cookie: coreCookie });
      }
      if (tiktokCookie !== coreCookie) {
        attempts.push({ tag: 'full', url: primaryUrl, cookie: tiktokCookie });
      }
      attempts.push({ tag: 'anon', url: primaryUrl, cookie: '' });
    } else {
      attempts.push({ tag: 'anon', url: primaryUrl, cookie: '' });
      if (fallbackUrl && fallbackUrl !== primaryUrl) {
        attempts.push({ tag: 'anon2', url: fallbackUrl, cookie: '' });
      }
    }

    const diag = [];
    if (!videoId) diag.push('no_vid');
    diag.push('ck=' + summarizeTikTokCookieFlags(tiktokCookie));
    let classifiedInfo = null;
    let privateInfo = false;
    let takeDownCode = 0;
    let sawCaptcha = false;
    let lastStatusErr = '';

    for (const att of attempts) {
      try {
        let isTiktokHost = false;
        try {
          const h = new URL(att.url).hostname.toLowerCase();
          isTiktokHost = h === 'tiktok.com' || h.endsWith('.tiktok.com');
        } catch (_) {
          isTiktokHost = att.url.toLowerCase().includes('tiktok.com');
        }
        const reqCookie = att.cookie && isTiktokHost ? att.cookie : '';
        const pageHeaders = {
          'User-Agent': DESKTOP_UA,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Referer': 'https://www.tiktok.com/',
        };
        if (reqCookie) {
          pageHeaders['Cookie'] = reqCookie;
        }
        let activeCookie = reqCookie;
        let wafNote = '';
        let resp = await global.NativeBridge.httpFetch(att.url, {
          headers: pageHeaders,
        });
        if (resp.ok && resp.text && resp.text.length < 8000 && resp.text.indexOf('id="wci"') >= 0 && resp.text.indexOf('id="cs"') >= 0) {
          const solved = solveTikTokWafChallenge(resp.text);
          if (solved) {
            wafNote = 'waf->';
            const challengeSetCookie = mergeCookies(resp.setCookie);
            activeCookie = mergeCookieStrings(reqCookie, challengeSetCookie, solved);
            const retryHeaders = Object.assign({}, pageHeaders, { Cookie: activeCookie });
            resp = await global.NativeBridge.httpFetch(att.url, { headers: retryHeaders });
          } else {
            wafNote = 'waf_fail->';
          }
        }
        if (!resp.ok || !resp.text) {
          diag.push(att.tag + ':' + wafNote + 'http=' + resp.status + ',len=' + (resp.text ? resp.text.length : 0));
          continue;
        }

        const respCookie = mergeCookies(resp.setCookie);
        const cookieHeader = mergeCookieStrings(activeCookie, respCookie);
        const dlHeaders = {
          'User-Agent': DESKTOP_UA,
          'Referer': 'https://www.tiktok.com/',
        };
        if (cookieHeader) dlHeaders['Cookie'] = cookieHeader;

        const extracted = extractTikTokDetailFromHtml(resp.text);
        const item = extracted.item;
        const detail = extracted.detail || {};
        const ctxNote =
          (extracted.hasUni
            ? ',u=' + (extracted.hasUser ? '1' : '0') + (extracted.region ? ',r=' + extracted.region : '')
            : '');

        if (!item) {
          const lowHtml = resp.text.toLowerCase();
          if (lowHtml.includes('verify-ele') || lowHtml.includes('tt-captcha') || lowHtml.includes('captcha')) {
            sawCaptcha = true;
            diag.push(att.tag + ':' + wafNote + 'captcha');
          } else if (detail.statusCode && detail.statusCode !== 0) {
            lastStatusErr =
              'statusCode=' + detail.statusCode + (detail.statusMsg ? '：' + detail.statusMsg : '');
            diag.push(att.tag + ':' + wafNote + 'sc=' + detail.statusCode + ctxNote);
          } else if (extracted.hasUni) {
            const ks = (extracted.scopeKeys || []).slice(0, 6).join('|');
            diag.push(att.tag + ':' + wafNote + 'no_item(' + (ks || 'empty_scope') + ctxNote + ')');
          } else {
            const tm = resp.text.match(/<title[^>]*>([^<]{1,40})<\/title>/i);
            const titleHint = tm ? tm[1].trim() : '';
            const hasWafTag = resp.text.indexOf('slardarClient') >= 0 || resp.text.indexOf('id="wci"') >= 0;
            diag.push(
              att.tag + ':' + wafNote + 'no_uni(len=' + resp.text.length +
              (hasWafTag ? ',waf' : '') + (titleHint ? ',' + titleHint : '') + ')'
            );
          }
          continue;
        }

        const { desc, author, media } = extractTikTokMediaFromItem(item, videoId, dlHeaders);
        if (media.length) {
          return {
            platform: 'tiktok',
            platformLabel: 'TikTok',
            author: author ? '@' + (item.author.uniqueId || author) : '',
            title: desc,
            sourceUrl: att.url,
            media,
          };
        }

        if (item.isContentClassified) {
          classifiedInfo = {
            code: item.ContentClassificationReason || '',
            withSession: !!reqCookie,
          };
          diag.push(att.tag + ':' + wafNote + 'classified(' + (classifiedInfo.code || 'yes') + ctxNote + ')');
          // 若带 Cookie 仍被分级拦截，不必再匿名请求
          if (reqCookie && att.tag === 'full') break;
          continue;
        }
        if (item.privateItem || item.secret || item.forFriend) {
          privateInfo = true;
          diag.push(att.tag + ':' + wafNote + 'private' + ctxNote);
          continue;
        }
        if (item.takeDown) {
          takeDownCode = item.takeDown;
          diag.push(att.tag + ':' + wafNote + 'takedown=' + item.takeDown + ctxNote);
          break;
        }
        diag.push(att.tag + ':' + wafNote + 'empty_media' + ctxNote);
      } catch (err) {
        diag.push(att.tag + ':err=' + ((err && err.message) || 'unknown').slice(0, 40));
      }
    }

    const diagStr = diag.length ? ' [' + diag.join('; ') + ']' : '';
    if (classifiedInfo) {
      const code = classifiedInfo.code ? '，原因码 ' + classifiedInfo.code : '';
      throw new Error(
        (hasTiktokSession
          ? '该 TikTok 视频受官方内容分级限制' + code + '，携带当前 Cookie 仍未下发视频流（可能账号未满足观看条件或需重新登录）'
          : '该 TikTok 视频受官方内容分级限制' + code + '，匿名网页端未下发视频流（可在设置中登录或导入 TikTok Cookie 后重试）') +
          diagStr
      );
    }
    if (privateInfo) {
      throw new Error(
        (hasTiktokSession
          ? '该 TikTok 视频为私密或仅好友可见，当前账号无权限读取'
          : '该 TikTok 视频为私密或仅好友可见，无法匿名读取') + diagStr
      );
    }
    if (takeDownCode) {
      throw new Error('该 TikTok 视频已被下架或限制访问（takeDown=' + takeDownCode + '）' + diagStr);
    }
    if (sawCaptcha) {
      throw new Error('TikTok 官方触发了人机验证，请稍后重试或切换网络' + diagStr);
    }
    if (lastStatusErr) {
      throw new Error('TikTok 官方未返回视频数据（' + lastStatusErr + '）' + diagStr);
    }
    throw new Error('TikTok 官方页面解析失败，请确认链接有效且当前网络可访问 tiktok.com' + diagStr);
  }

  function extractElementClassById(html, elId) {
    const tagRe = new RegExp('<[^>]+\\bid=["\']' + elId + '["\'][^>]*>', 'i');
    const tagMatch = html.match(tagRe);
    if (!tagMatch) return '';
    const clsMatch = tagMatch[0].match(/\bclass=["\']([^"\']*)["\']/i);
    return clsMatch ? clsMatch[1].trim() : '';
  }

  function b64ToBytes(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const padLen = (4 - (clean.length % 4)) % 4;
    const bin = atob(clean + '='.repeat(padLen));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function sha256Bytes(msg) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

    const len = msg.length;
    const bitLen = len * 8;
    const paddedLen = Math.ceil((len + 9) / 64) * 64;
    const buf = new Uint8Array(paddedLen);
    buf.set(msg);
    buf[len] = 0x80;
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    buf[paddedLen - 8] = (hi >>> 24) & 0xff;
    buf[paddedLen - 7] = (hi >>> 16) & 0xff;
    buf[paddedLen - 6] = (hi >>> 8) & 0xff;
    buf[paddedLen - 5] = hi & 0xff;
    buf[paddedLen - 4] = (lo >>> 24) & 0xff;
    buf[paddedLen - 3] = (lo >>> 16) & 0xff;
    buf[paddedLen - 2] = (lo >>> 8) & 0xff;
    buf[paddedLen - 1] = lo & 0xff;

    const w = new Int32Array(64);
    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) {
        const j = off + i * 4;
        w[i] = (buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3];
      }
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }

    const out = new Uint8Array(32);
    const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let i = 0; i < 8; i++) {
      out[i * 4] = (hs[i] >>> 24) & 0xff;
      out[i * 4 + 1] = (hs[i] >>> 16) & 0xff;
      out[i * 4 + 2] = (hs[i] >>> 8) & 0xff;
      out[i * 4 + 3] = hs[i] & 0xff;
    }
    return out;
  }

  function solveTikTokWafChallenge(html) {
    try {
      const wciName = extractElementClassById(html, 'wci');
      const csB64 = extractElementClassById(html, 'cs');
      if (!wciName || !csB64) return '';
      const payloadBytes = b64ToBytes(csB64);
      let jsonStr = '';
      for (let i = 0; i < payloadBytes.length; i++) jsonStr += String.fromCharCode(payloadBytes[i]);
      const data = JSON.parse(jsonStr);
      if (!data || !data.v || !data.v.a || !data.v.c) return '';
      const prefix = b64ToBytes(data.v.a);
      const target = b64ToBytes(data.v.c);
      if (target.length !== 32) return '';

      let found = -1;
      for (let i = 0; i < 200000; i++) {
        const s = String(i);
        const input = new Uint8Array(prefix.length + s.length);
        input.set(prefix);
        for (let k = 0; k < s.length; k++) input[prefix.length + k] = s.charCodeAt(k);
        const digest = sha256Bytes(input);
        let match = true;
        for (let k = 0; k < 32; k++) {
          if (digest[k] !== target[k]) { match = false; break; }
        }
        if (match) { found = i; break; }
      }
      if (found < 0) return '';

      data.d = btoa(String(found));
      const solStr = JSON.stringify(data);
      const solBytes = new Uint8Array(solStr.length);
      for (let i = 0; i < solStr.length; i++) solBytes[i] = solStr.charCodeAt(i);
      const cookies = [wciName + '=' + bytesToB64(solBytes)];

      const rciName = extractElementClassById(html, 'rci');
      const rsVal = extractElementClassById(html, 'rs');
      if (rciName && rsVal) cookies.push(rciName + '=' + rsVal);
      return cookies.join('; ');
    } catch (_) {
      return '';
    }
  }

  function sliceScriptById(html, scriptId) {
    const marker = 'id="' + scriptId + '"';
    const idx = html.indexOf(marker);
    if (idx < 0) return '';
    const start = html.indexOf('>', idx + marker.length);
    if (start < 0) return '';
    const end = html.indexOf('</script>', start + 1);
    if (end < 0) return '';
    return html.slice(start + 1, end);
  }

  function extractTikTokDetailFromHtml(html) {
    // 1. __UNIVERSAL_DATA_FOR_REHYDRATION__ (indexOf 切片，比大 HTML 正则更快)
    const uniText = sliceScriptById(html, '__UNIVERSAL_DATA_FOR_REHYDRATION__');
    if (uniText) {
      try {
        const data = JSON.parse(uniText);
        const scope = data['__DEFAULT_SCOPE__'] || {};
        const scopeKeys = Object.keys(scope);
        const appCtx = scope['webapp.app-context'] || {};
        const hasUser = !!(
          appCtx.user &&
          (appCtx.user.uid || appCtx.user.uniqueId || appCtx.user.secUid)
        );
        const region = appCtx.region || '';
        const detail = scope['webapp.video-detail'] || scope['webapp.reflow.video.detail'] || {};
        if (detail.itemInfo && detail.itemInfo.itemStruct) {
          return { item: detail.itemInfo.itemStruct, detail, hasUni: true, scopeKeys, hasUser, region };
        }
        return { item: null, detail, hasUni: true, scopeKeys, hasUser, region };
      } catch (_) {
        return { item: null, detail: {}, hasUni: true, scopeKeys: ['json_err'], hasUser: false, region: '' };
      }
    }

    // 2. SIGI_STATE (兼容旧版/地区页面)
    const sigiText = sliceScriptById(html, 'SIGI_STATE');
    if (sigiText) {
      try {
        const data = JSON.parse(sigiText);
        const itemModule = data.ItemModule || {};
        const keys = Object.keys(itemModule);
        if (keys.length) return { item: itemModule[keys[0]], detail: {}, hasUni: false, scopeKeys: ['SIGI_STATE'] };
      } catch (_) {}
    }
    return { item: null, detail: {}, hasUni: false, scopeKeys: [] };
  }

  // ==================== 2. X / Twitter 官方直连 ====================
  function extractTweetId(url) {
    const m = String(url || '').match(/\/(?:status|statuses)\/(\d{5,22})/);
    return m ? m[1] : '';
  }

  const X_GUEST_CACHE_KEY = 'mediadrop_x_guest_v1';
  const X_GUEST_TTL_MS = 2 * 60 * 60 * 1000;

  async function fetchXGuestToken(forceRefresh) {
    if (!forceRefresh) {
      try {
        const cached = JSON.parse(localStorage.getItem(X_GUEST_CACHE_KEY) || 'null');
        if (cached && cached.token && Date.now() - (cached.ts || 0) < X_GUEST_TTL_MS) {
          return cached.token;
        }
      } catch (_) {}
    }
    const resp = await global.NativeBridge.httpFetch('https://api.x.com/1.1/guest/activate.json', {
      method: 'POST',
      headers: {
        'Authorization': X_PUBLIC_BEARER,
        'User-Agent': DESKTOP_UA,
        'Accept': 'application/json',
      },
    });
    if (!resp.ok) throw new Error('获取 X 官方 Guest Token 失败 (' + resp.status + ')');
    const json = JSON.parse(resp.text);
    if (!json.guest_token) throw new Error('X 官方未返回 guest_token');
    try {
      localStorage.setItem(X_GUEST_CACHE_KEY, JSON.stringify({ token: json.guest_token, ts: Date.now() }));
    } catch (_) {}
    return json.guest_token;
  }

  function getCachedXQueryIds() {
    const ids = [];
    try {
      const cached = localStorage.getItem(X_QID_CACHE_KEY);
      if (cached && /^[A-Za-z0-9_-]{15,32}$/.test(cached)) ids.push(cached);
    } catch (_) {}
    for (const q of X_DEFAULT_QIDS) {
      if (!ids.includes(q)) ids.push(q);
    }
    return ids;
  }

  async function discoverLatestXQueryId(tweetUrl) {
    try {
      const resp = await global.NativeBridge.httpFetch(tweetUrl || 'https://x.com/jack/status/20', {
        headers: { 'User-Agent': DESKTOP_UA },
      });
      if (!resp.ok || !resp.text) return '';
      const matches = resp.text.match(/https:\/\/abs\.twimg\.com\/x-web\/[^"'\s<>]+\.js/g) || [];
      const unique = Array.from(new Set(matches)).slice(0, 12);
      for (const jsUrl of unique) {
        try {
          const jr = await global.NativeBridge.httpFetch(jsUrl, { headers: { 'User-Agent': DESKTOP_UA } });
          if (!jr.ok || !jr.text || !jr.text.includes('TweetResultByRestId')) continue;
          const m =
            jr.text.match(/id:[`"']([A-Za-z0-9_-]{15,32})[`"'],metadata:\{\},name:[`"']TweetResultByRestId[`"']/) ||
            jr.text.match(/queryId:[`"']([A-Za-z0-9_-]{15,32})[`"'],operationName:[`"']TweetResultByRestId[`"']/);
          if (m && m[1]) {
            try { localStorage.setItem(X_QID_CACHE_KEY, m[1]); } catch (_) {}
            return m[1];
          }
        } catch (_) {}
      }
    } catch (_) {}
    return '';
  }

  async function queryXTweetById(qid, tweetId, isLoggedIn, headers) {
    const varsObj = {
      restId: tweetId,
      withFocalTweet: true,
      __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: !!isLoggedIn,
      __relay_internal__pv__replydownvoteenabledrelayprovider: false,
      __relay_internal__pv__xclientsfeaturestweetcomponentspostctapostctafetchenabledrelayprovider: false,
      __relay_internal__pv__xclientsfeaturestweetcomponentsgrokanalyzepostrelayprovider: false,
      __relay_internal__pv__xclientsfeaturestranslationgroktranslatedpostenabledrelayprovider: false,
      __relay_internal__pv__xclientsfeaturestranslationnoteautotranslationenabledrelayprovider: false,
      __relay_internal__pv__brandpartnerlabelenabledrelayprovider: false,
      __relay_internal__pv__brandpartnerreviewenabledrelayprovider: false,
      __relay_internal__pv__xclientsfeaturestweetcomponentsmediavideochaptersfetchenabledrelayprovider: false,
      __relay_internal__pv__composerv2enabledrelayprovider: false,
      __relay_internal__pv__xclientsfeaturestweetliveeventpostcontextliveeventpostcontextenabledrelayprovider: false,
      __relay_internal__pv__xclientsfeaturestweetsportspostcontextenabledrelayprovider: false,
    };

    for (let attempt = 0; attempt < 6; attempt++) {
      const apiUrl =
        'https://api.x.com/graphql/' +
        qid +
        '/TweetResultByRestId?variables=' +
        encodeURIComponent(JSON.stringify(varsObj));
      const resp = await global.NativeBridge.httpFetch(apiUrl, { headers });
      if (resp.ok) {
        return { ok: true, status: resp.status, json: JSON.parse(resp.text) };
      }
      if (resp.status === 422 && resp.text && resp.text.includes('must be defined')) {
        try {
          const errJson = JSON.parse(resp.text);
          const err = errJson.errors && errJson.errors[0];
          const path = err && err.path;
          if (Array.isArray(path) && path.length >= 2 && path[0] === 'variable') {
            varsObj[path[1]] = false;
            continue;
          }
        } catch (_) {}
      }
      return { ok: false, status: resp.status, text: resp.text || '' };
    }
    return { ok: false, status: 422, text: '' };
  }

  async function parseX(inputUrl, config) {
    let targetUrl = inputUrl;
    if (!extractTweetId(targetUrl)) {
      targetUrl = await global.NativeBridge.resolveUrl(targetUrl, { 'User-Agent': DESKTOP_UA });
    }
    const tweetId = extractTweetId(targetUrl);
    if (!tweetId) throw new Error('未能从链接中识别出 X/Twitter 推文 ID');

    const xCookie = (config && config.xCookie) || '';
    const ct0 = parseCookieValue(xCookie, 'ct0');
    const isLoggedIn = !!(xCookie && ct0);

    const headers = {
      'Authorization': X_PUBLIC_BEARER,
      'User-Agent': DESKTOP_UA,
      'Accept': 'application/json',
      'Referer': 'https://x.com/',
      'Origin': 'https://x.com',
      'X-Twitter-Active-User': 'yes',
      'X-Twitter-Client-Language': 'en',
    };

    if (isLoggedIn) {
      headers['Cookie'] = xCookie;
      headers['X-Csrf-Token'] = ct0;
      headers['X-Twitter-Auth-Type'] = 'OAuth2Session';
    } else {
      const guestToken = await fetchXGuestToken();
      headers['X-Guest-Token'] = guestToken;
    }

    const qids = getCachedXQueryIds();
    let lastErr = null;
    let saw404 = false;
    let retriedGuest = false;

    for (const qid of qids) {
      try {
        let out = await queryXTweetById(qid, tweetId, isLoggedIn, headers);
        // 若缓存的 guest_token 失效，强制刷新一次再试
        if (!out.ok && !isLoggedIn && !retriedGuest && (out.status === 401 || out.status === 403 || out.status === 429)) {
          retriedGuest = true;
          headers['X-Guest-Token'] = await fetchXGuestToken(true);
          out = await queryXTweetById(qid, tweetId, isLoggedIn, headers);
        }
        if (out.ok) {
          const parsed = extractXResultFromGraphql(out.json, tweetId, targetUrl);
          if (parsed) return parsed;
        } else {
          if (out.status === 404) saw404 = true;
          lastErr = new Error('X 官方 GraphQL 返回 HTTP ' + out.status);
        }
      } catch (err) {
        if (
          err &&
          err.message &&
          (err.message.includes('不包含视频或图片') ||
            err.message.includes('当前不可访问') ||
            err.message.includes('未找到可直下'))
        ) {
          throw err;
        }
        lastErr = err;
      }
    }

    if (saw404) {
      const freshQid = await discoverLatestXQueryId(targetUrl);
      if (freshQid && !qids.includes(freshQid)) {
        const out = await queryXTweetById(freshQid, tweetId, isLoggedIn, headers);
        if (out.ok) {
          const parsed = extractXResultFromGraphql(out.json, tweetId, targetUrl);
          if (parsed) return parsed;
        }
      }
    }

    throw lastErr || new Error('X 官方接口未返回媒体内容（可能是受保护/敏感内容，可在设置中登录或填入 X 官方 Cookie 重试）');
  }

  function extractXMediaEntities(node) {
    if (!node) return [];
    if (Array.isArray(node.media_entities2) && node.media_entities2.length) {
      return node.media_entities2;
    }
    if (Array.isArray(node.media_entities) && node.media_entities.length) {
      return node.media_entities;
    }
    const leg = node.legacy || {};
    if (leg.extended_entities && Array.isArray(leg.extended_entities.media) && leg.extended_entities.media.length) {
      return leg.extended_entities.media;
    }
    if (leg.entities && Array.isArray(leg.entities.media) && leg.entities.media.length) {
      return leg.entities.media;
    }
    // 兼容 unified_card 中的 media_entities（部分视频/引用/卡片推文）
    let cardObj = null;
    if (node.unified_card && typeof node.unified_card === 'object') {
      cardObj = node.unified_card;
    } else if (typeof node.unified_card === 'string') {
      try {
        cardObj = JSON.parse(node.unified_card);
      } catch (_) {}
    } else {
      const bindingValues =
        (node.card && node.card.legacy && node.card.legacy.binding_values) ||
        (node.card && node.card.binding_values);
      if (Array.isArray(bindingValues)) {
        const unified = bindingValues.find((b) => b && b.key === 'unified_card');
        const rawJson = unified && unified.value && unified.value.string_value;
        if (rawJson) {
          try {
            cardObj = JSON.parse(rawJson);
          } catch (_) {}
        }
      }
    }
    if (cardObj && cardObj.media_entities && typeof cardObj.media_entities === 'object') {
      const list = Object.values(cardObj.media_entities);
      if (list.length) return list;
    }
    return [];
  }

  function unwrapXTweetNode(node) {
    if (!node) return null;
    if (node.__typename === 'TweetWithVisibilityResults' && node.tweet) {
      return node.tweet;
    }
    return node;
  }

  function extractXResultFromGraphql(json, tweetId, sourceUrl) {
    const data = (json && json.data) || {};
    let result = unwrapXTweetNode(
      (data.tweet_result_by_rest_id && data.tweet_result_by_rest_id.result) ||
      (data.tweetResult && data.tweetResult.result)
    );
    if (!result) return null;
    if (result.__typename === 'TweetTombstone' || result.__typename === 'TweetUnavailable') {
      const reason =
        (result.tombstone && result.tombstone.text && result.tombstone.text.text) ||
        result.reason ||
        result.__typename;
      throw new Error('X 推文当前不可访问（' + reason + '），可能是受保护/年龄限制内容，可在设置中登录或填入自己的 X Cookie 后重试');
    }

    const rtResult = unwrapXTweetNode(
      (result.retweeted_status_result && result.retweeted_status_result.result) ||
      (result.legacy && result.legacy.retweeted_status_result && result.legacy.retweeted_status_result.result)
    );
    const qtResult = unwrapXTweetNode(result.quoted_status_result && result.quoted_status_result.result);

    let mediaNode = result;
    let extMedia = extractXMediaEntities(result);
    if (!extMedia.length && rtResult) {
      const rtMedia = extractXMediaEntities(rtResult);
      if (rtMedia.length) {
        extMedia = rtMedia;
        mediaNode = rtResult;
      }
    }
    if (!extMedia.length && qtResult) {
      const qtMedia = extractXMediaEntities(qtResult);
      if (qtMedia.length) {
        extMedia = qtMedia;
        mediaNode = qtResult;
      }
    }

    if (!extMedia.length) {
      const keys = Object.keys(result).slice(0, 12).join(',');
      throw new Error('该推文不包含视频或图片 [' + (result.__typename || 'unknown') + ': ' + keys + ']');
    }

    const legacy = result.legacy || {};
    const mediaLegacy = (mediaNode && mediaNode.legacy) || {};
    const userObj =
      (result.core && result.core.user_results && result.core.user_results.result) ||
      (mediaNode.core && mediaNode.core.user_results && mediaNode.core.user_results.result) ||
      {};
    const screenName =
      (userObj.core && userObj.core.screen_name) ||
      (userObj.legacy && userObj.legacy.screen_name) ||
      '';
    const title = legacy.full_text || legacy.text || mediaLegacy.full_text || mediaLegacy.text || 'X 媒体内容';
    const baseName = sanitizeFilename((screenName ? screenName + '_' : '') + title, 'x_' + tweetId);

    const media = [];
    extMedia.forEach((m, idx) => {
      const thumb = m.media_url_https || m.mediaUrlHttps || '';
      const vinfo = m.video_info || m.videoInfo;
      const mtype = m.type || (vinfo ? 'video' : 'photo');
      if (mtype === 'video' || mtype === 'animated_gif' || vinfo) {
        const variants = ((vinfo && vinfo.variants) || [])
          .filter((v) => v && (v.content_type === 'video/mp4' || v.contentType === 'video/mp4') && v.url)
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        if (variants.length) {
          const top = variants[0];
          const resMatch = top.url.match(/\/(\d+x\d+)\//);
          media.push({
            type: 'video',
            label: mtype === 'animated_gif' ? 'GIF 转 MP4' : '最高清无水印视频 ' + (idx + 1),
            meta: [resMatch ? resMatch[1] : '', formatBitrate(top.bitrate)].filter(Boolean).join(' · ') || 'X 官方 MP4',
            url: top.url,
            thumb,
            filename: baseName + '_' + (idx + 1) + '.mp4',
            headers: { 'User-Agent': DESKTOP_UA, 'Referer': 'https://x.com/' },
          });
        }
      } else if (thumb) {
        const origUrl = thumb + (thumb.includes('?') ? '&' : '?') + 'name=orig';
        media.push({
          type: 'image',
          label: '原图 ' + (idx + 1),
          meta: 'X 官方原图',
          url: origUrl,
          thumb,
          filename: baseName + '_' + (idx + 1) + '.jpg',
          headers: { 'User-Agent': DESKTOP_UA, 'Referer': 'https://x.com/' },
        });
      }
    });

    if (!media.length) {
      throw new Error('已检测到推文媒体节点，但未找到可直下的 MP4 或原图（可能仅为流媒体清单）');
    }
    return {
      platform: 'x',
      platformLabel: 'X / Twitter',
      author: screenName ? '@' + screenName : '',
      title,
      sourceUrl,
      media,
    };
  }

  // ==================== 3. Instagram 官方直连 ====================
  function extractIgShortcode(url) {
    const m = String(url || '').match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,20})/);
    return m ? m[1] : '';
  }

  function shortcodeToMediaId(shortcode) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let id = BigInt(0);
    for (let i = 0; i < shortcode.length; i++) {
      const idx = alphabet.indexOf(shortcode[i]);
      if (idx < 0) return '';
      id = id * BigInt(64) + BigInt(idx);
    }
    return id.toString();
  }

  async function parseInstagram(inputUrl, config) {
    let targetUrl = inputUrl;
    if (!extractIgShortcode(targetUrl)) {
      targetUrl = await global.NativeBridge.resolveUrl(targetUrl, { 'User-Agent': IPHONE_UA });
    }
    const shortcode = extractIgShortcode(targetUrl);
    if (!shortcode) throw new Error('未能识别 Instagram 帖子/Reel 短码，请粘贴完整链接');

    const igCookie = (config && config.igCookie) || '';
    const hasSession = igCookie.includes('sessionid=');
    const csrf = parseCookieValue(igCookie, 'csrftoken') || 'missing';
    const baseHeaders = {
      'User-Agent': DESKTOP_UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': 'https://www.instagram.com/reel/' + shortcode + '/',
    };
    if (igCookie) baseHeaders['Cookie'] = igCookie;

    const diag = [];

    // Tier-1: 带 Cookie 直调 Instagram 官方 Web API (media/{id}/info/)
    if (hasSession) {
      try {
        const mediaId = shortcodeToMediaId(shortcode);
        if (mediaId) {
          const apiHeaders = Object.assign({}, baseHeaders, {
            'Accept': '*/*',
            'Origin': 'https://www.instagram.com',
            'X-IG-App-ID': '936619743392459',
            'X-ASBD-ID': '129477',
            'X-CSRFToken': csrf,
            'X-Requested-With': 'XMLHttpRequest',
            'Sec-Fetch-Site': 'same-origin',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Dest': 'empty',
          });
          const resp = await global.NativeBridge.httpFetch(
            'https://www.instagram.com/api/v1/media/' + mediaId + '/info/',
            { headers: apiHeaders }
          );
          diag.push('info:' + resp.status);
          if (resp.ok && resp.text && resp.text.trim().startsWith('{')) {
            const parsed = extractIgFromMediaApi(JSON.parse(resp.text), shortcode, targetUrl, baseHeaders);
            if (parsed) return parsed;
          }
        }
      } catch (e) {
        diag.push('info:err');
      }

      // Tier-2: 官方 Web GraphQL (PolarisPostActionLoadPostQueryQuery)
      for (const docId of ['8845758582119845', '10015901848480474']) {
        try {
          const gqlHeaders = Object.assign({}, baseHeaders, {
            'Accept': '*/*',
            'Content-Type': 'application/x-www-form-urlencoded',
            'Origin': 'https://www.instagram.com',
            'X-IG-App-ID': '936619743392459',
            'X-ASBD-ID': '129477',
            'X-CSRFToken': csrf,
            'X-Requested-With': 'XMLHttpRequest',
            'Sec-Fetch-Site': 'same-origin',
          });
          const body =
            'variables=' +
            encodeURIComponent(JSON.stringify({ shortcode })) +
            '&doc_id=' +
            docId;
          const resp = await global.NativeBridge.httpFetch(
            'https://www.instagram.com/graphql/query',
            { method: 'POST', headers: gqlHeaders, body }
          );
          diag.push('gql:' + resp.status);
          if (resp.ok && resp.text && resp.text.trim().startsWith('{')) {
            const j = JSON.parse(resp.text);
            const node = (j.data && (j.data.xdt_shortcode_media || j.data.shortcode_media)) || null;
            const parsed = node ? extractIgFromGraphqlNode(node, shortcode, targetUrl, baseHeaders) : null;
            if (parsed) return parsed;
          }
        } catch (e) {
          diag.push('gql:err');
        }
      }
    } else {
      diag.push('no_sessionid');
    }

    // Tier-3: 官方 Embed 页 & 官方帖子页直解析
    const candidates = [
      'https://www.instagram.com/reel/' + shortcode + '/',
      'https://www.instagram.com/p/' + shortcode + '/',
      'https://www.instagram.com/reel/' + shortcode + '/embed/captioned/',
      'https://www.instagram.com/p/' + shortcode + '/embed/captioned/',
    ];

    let hitLoginWall = false;
    for (const pageUrl of candidates) {
      try {
        const resp = await global.NativeBridge.httpFetch(pageUrl, { headers: baseHeaders });
        diag.push('html:' + resp.status);
        if (!resp.ok || !resp.text) continue;
        const html = resp.text;
        const parsed = extractIgFromHtml(html, shortcode, pageUrl, baseHeaders);
        if (parsed) return parsed;
        if (html.includes('/accounts/login') || html.includes('"Login"') || html.includes('login_form')) {
          hitLoginWall = true;
        }
      } catch (e) {
        diag.push('html:err');
      }
    }

    const diagStr = diag.length ? ' [' + diag.join(', ') + ']' : '';
    if (hitLoginWall && !hasSession) {
      throw new Error('Instagram 官方拦截了免登访问（登录墙）。请在右上角「设置」中完成登录后重试。' + diagStr);
    }
    throw new Error('未能从 Instagram 官方提取到媒体直链' + diagStr + '。可检查链接或重新登录 Instagram。');
  }

  function extractIgFromGraphqlNode(node, shortcode, sourceUrl, headers) {
    const username = (node.owner && node.owner.username) || '';
    const edges = node.edge_media_to_caption && node.edge_media_to_caption.edges;
    const caption = (edges && edges[0] && edges[0].node && edges[0].node.text) || 'Instagram 媒体';
    const baseName = sanitizeFilename((username ? username + '_' : '') + caption, 'ig_' + shortcode);
    const media = [];

    const pushNode = (n, suffix) => {
      const thumb = n.display_url || n.thumbnail_src || '';
      if (n.is_video && n.video_url) {
        media.push({
          type: 'video',
          label: '高清无水印视频' + suffix,
          meta: (n.dimensions && n.dimensions.width ? n.dimensions.width + '×' + n.dimensions.height : 'Instagram 官方 MP4'),
          url: n.video_url,
          thumb,
          filename: baseName + suffix.replace(/\s+/g, '_') + '.mp4',
          headers,
        });
      } else if (thumb) {
        media.push({
          type: 'image',
          label: '原图' + suffix,
          meta: 'Instagram 官方原图',
          url: thumb,
          thumb,
          filename: baseName + suffix.replace(/\s+/g, '_') + '.jpg',
          headers,
        });
      }
    };

    const sidecar = node.edge_sidecar_to_children && node.edge_sidecar_to_children.edges;
    if (Array.isArray(sidecar) && sidecar.length) {
      sidecar.forEach((e, idx) => e && e.node && pushNode(e.node, ' ' + (idx + 1)));
    } else {
      pushNode(node, '');
    }

    if (!media.length) return null;
    return {
      platform: 'instagram',
      platformLabel: 'Instagram',
      author: username ? '@' + username : '',
      title: caption,
      sourceUrl,
      media,
    };
  }

  function extractIgFromMediaApi(json, shortcode, sourceUrl, headers) {
    const items = json && json.items;
    if (!Array.isArray(items) || !items.length) return null;
    const item = items[0];
    const username = (item.user && item.user.username) || '';
    const caption = (item.caption && item.caption.text) || 'Instagram 媒体';
    const baseName = sanitizeFilename((username ? username + '_' : '') + caption, 'ig_' + shortcode);
    const media = [];

    const collect = (node, idxSuffix) => {
      const thumb =
        (node.image_versions2 && node.image_versions2.candidates && node.image_versions2.candidates[0] && node.image_versions2.candidates[0].url) || '';
      if (Array.isArray(node.video_versions) && node.video_versions.length) {
        const sorted = node.video_versions.slice().sort((a, b) => (b.width || 0) - (a.width || 0));
        const best = sorted[0];
        media.push({
          type: 'video',
          label: '高清无水印视频' + idxSuffix,
          meta: best.width && best.height ? best.width + '×' + best.height : 'Instagram 官方 MP4',
          url: best.url,
          thumb,
          filename: baseName + idxSuffix.replace(/\s+/g, '_') + '.mp4',
          headers,
        });
      } else if (thumb) {
        media.push({
          type: 'image',
          label: '原图' + idxSuffix,
          meta: 'Instagram 官方原图',
          url: thumb,
          thumb,
          filename: baseName + idxSuffix.replace(/\s+/g, '_') + '.jpg',
          headers,
        });
      }
    };

    if (Array.isArray(item.carousel_media) && item.carousel_media.length) {
      item.carousel_media.forEach((c, idx) => collect(c, ' ' + (idx + 1)));
    } else {
      collect(item, '');
    }

    if (!media.length) return null;
    return {
      platform: 'instagram',
      platformLabel: 'Instagram',
      author: username ? '@' + username : '',
      title: caption,
      sourceUrl,
      media,
    };
  }

  function extractIgFromHtml(html, shortcode, pageUrl, headers) {
    const media = [];
    const seen = new Set();

    const pushUrl = (rawUrl, type, label) => {
      const url = unescapeJsonStr(rawUrl);
      if (!url || !url.startsWith('http') || seen.has(url)) return;
      seen.add(url);
      media.push({
        type,
        label,
        meta: type === 'video' ? 'Instagram 官方视频' : 'Instagram 官方原图',
        url,
        thumb: type === 'image' ? url : '',
        filename: 'ig_' + shortcode + '_' + media.length + (type === 'video' ? '.mp4' : '.jpg'),
        headers,
      });
    };

    // video_url 字段
    const vidMatches = html.matchAll(/"video_url"\s*:\s*"([^"]+)"/g);
    for (const m of vidMatches) {
      pushUrl(m[1], 'video', '无水印视频 ' + (media.length + 1));
    }

    // video_versions 数组中的 url
    const verMatches = html.matchAll(/"video_versions"\s*:\s*\[\s*\{[^}]*"url"\s*:\s*"([^"]+)"/g);
    for (const m of verMatches) {
      pushUrl(m[1], 'video', '高清视频 ' + (media.length + 1));
    }

    // og:video meta
    const ogVid = html.match(/<meta[^>]+property="og:video"[^>]+content="([^"]+)"/i);
    if (ogVid) pushUrl(ogVid[1], 'video', '无水印视频');

    // display_url（仅在未抓到视频时回退图片）
    if (!media.length) {
      const imgMatches = html.matchAll(/"display_url"\s*:\s*"([^"]+)"/g);
      for (const m of imgMatches) {
        pushUrl(m[1], 'image', '原图 ' + (media.length + 1));
        if (media.length >= 10) break;
      }
    }

    if (!media.length) return null;
    return {
      platform: 'instagram',
      platformLabel: 'Instagram',
      author: '',
      title: 'Instagram 帖子 (' + shortcode + ')',
      sourceUrl: pageUrl,
      media,
    };
  }

  async function parseAny(rawInput, config) {
    const url = extractUrl(rawInput);
    if (!url) throw new Error('未检测到有效链接，请粘贴 X、Instagram 或 TikTok 链接');
    const platform = detectPlatform(url);
    if (platform === 'tiktok') return await parseTikTok(url, config);
    if (platform === 'x') return await parseX(url, config);
    if (platform === 'instagram') return await parseInstagram(url, config);
    throw new Error('暂不支持该链接，仅支持 X / Instagram / TikTok 官方链接');
  }

  global.MediaParsers = {
    extractUrl,
    detectPlatform,
    parseAny,
  };
})(window);
