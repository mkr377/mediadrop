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

  // ==================== 1. TikTok 官方直连 ====================
  function extractTikTokId(url) {
    const m = String(url || '').match(/\/(?:video|photo)\/(\d{15,22})/);
    return m ? m[1] : '';
  }

  async function parseTikTok(inputUrl) {
    let targetUrl = inputUrl;
    if (!extractTikTokId(targetUrl)) {
      targetUrl = await global.NativeBridge.resolveUrl(targetUrl, { 'User-Agent': IPHONE_UA });
    }
    const videoId = extractTikTokId(targetUrl);
    const pageCandidates = [];
    if (videoId) {
      pageCandidates.push('https://www.tiktok.com/@_/video/' + videoId);
    }
    pageCandidates.push(targetUrl);

    let lastErr = null;
    for (const pageUrl of pageCandidates) {
      try {
        const resp = await global.NativeBridge.httpFetch(pageUrl, {
          headers: {
            'User-Agent': DESKTOP_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Referer': 'https://www.tiktok.com/',
          },
        });
        if (!resp.ok || !resp.text) continue;

        const cookieHeader = mergeCookies(resp.setCookie);
        const dlHeaders = {
          'User-Agent': DESKTOP_UA,
          'Referer': 'https://www.tiktok.com/',
        };
        if (cookieHeader) dlHeaders['Cookie'] = cookieHeader;

        const item = extractTikTokItemFromHtml(resp.text);
        if (!item) {
          if (resp.text.includes('captcha') || resp.text.includes('verify-ele')) {
            lastErr = new Error('TikTok 官方触发了人机验证，请稍后重试或切换网络');
          }
          continue;
        }

        const desc = item.desc || 'TikTok 无水印视频';
        const author = (item.author && (item.author.nickname || item.author.uniqueId)) || '';
        const baseName = sanitizeFilename((author ? author + '_' : '') + desc, 'tiktok_' + (item.id || videoId));
        const media = [];

        // 图文帖子 (imagePost)
        if (item.imagePost && Array.isArray(item.imagePost.images) && item.imagePost.images.length) {
          item.imagePost.images.forEach((img, idx) => {
            const urlList = (img.imageURL && img.imageURL.urlList) || [];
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

        // 视频无水印流 (playAddr / bitrateInfo)
        const vid = item.video || {};
        const cover = vid.cover || vid.originCover || vid.dynamicCover || '';
        const seen = new Set();

        if (Array.isArray(vid.bitrateInfo) && vid.bitrateInfo.length) {
          const sorted = vid.bitrateInfo.slice().sort((a, b) => (b.Bitrate || 0) - (a.Bitrate || 0));
          for (const bi of sorted) {
            const playAddrObj = bi.PlayAddr || {};
            const urls = playAddrObj.UrlList || [];
            const bestUrl = urls.find((u) => u && u.startsWith('http') && !u.includes('watermark=1')) || urls[0];
            if (!bestUrl || seen.has(bestUrl)) continue;
            seen.add(bestUrl);
            const gear = bi.GearName || '无水印视频';
            const sizeMb = playAddrObj.DataSize ? (playAddrObj.DataSize / 1048576).toFixed(1) + ' MB' : '';
            const metaParts = [bi.CodecType || '', formatBitrate(bi.Bitrate), sizeMb].filter(Boolean);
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

        if (vid.playAddr && !seen.has(vid.playAddr)) {
          seen.add(vid.playAddr);
          media.unshift({
            type: 'video',
            label: '默认无水印 MP4',
            meta: (vid.width && vid.height ? vid.width + '×' + vid.height + ' · ' : '') + (vid.duration ? vid.duration + 's' : '官方 playAddr'),
            url: vid.playAddr,
            thumb: cover,
            filename: baseName + '.mp4',
            headers: dlHeaders,
          });
        }

        if (!media.length) {
          lastErr = new Error('已读取 TikTok 官方页面，但未找到可下载的无水印媒体地址');
          continue;
        }

        return {
          platform: 'tiktok',
          platformLabel: 'TikTok',
          author: author ? '@' + (item.author.uniqueId || author) : '',
          title: desc,
          sourceUrl: pageUrl,
          media,
        };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('TikTok 官方页面解析失败，请确认链接有效且当前网络可访问 tiktok.com');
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

  function extractTikTokItemFromHtml(html) {
    // 1. __UNIVERSAL_DATA_FOR_REHYDRATION__ (indexOf 切片，比大 HTML 正则更快)
    const uniText = sliceScriptById(html, '__UNIVERSAL_DATA_FOR_REHYDRATION__');
    if (uniText) {
      try {
        const data = JSON.parse(uniText);
        const scope = data['__DEFAULT_SCOPE__'] || {};
        const detail = scope['webapp.video-detail'] || {};
        if (detail.itemInfo && detail.itemInfo.itemStruct) {
          return detail.itemInfo.itemStruct;
        }
      } catch (_) {}
    }

    // 2. SIGI_STATE (兼容旧版/地区页面)
    const sigiText = sliceScriptById(html, 'SIGI_STATE');
    if (sigiText) {
      try {
        const data = JSON.parse(sigiText);
        const itemModule = data.ItemModule || {};
        const keys = Object.keys(itemModule);
        if (keys.length) return itemModule[keys[0]];
      } catch (_) {}
    }
    return null;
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
        if (err && err.message && err.message.includes('不包含视频或图片')) throw err;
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

    throw lastErr || new Error('X 官方接口未返回媒体内容（可能是受保护/敏感内容，可在设置中填入 X 官方 Cookie 重试）');
  }

  function extractXResultFromGraphql(json, tweetId, sourceUrl) {
    const data = (json && json.data) || {};
    let result =
      (data.tweet_result_by_rest_id && data.tweet_result_by_rest_id.result) ||
      (data.tweetResult && data.tweetResult.result);
    if (!result) return null;
    if (result.__typename === 'TweetWithVisibilityResults' && result.tweet) {
      result = result.tweet;
    }
    const legacy = result.legacy || {};
    const userObj =
      (result.core && result.core.user_results && result.core.user_results.result) || {};
    const screenName =
      (userObj.core && userObj.core.screen_name) ||
      (userObj.legacy && userObj.legacy.screen_name) ||
      '';
    const title = legacy.full_text || legacy.text || 'X 媒体内容';
    const baseName = sanitizeFilename((screenName ? screenName + '_' : '') + title, 'x_' + tweetId);

    const extMedia =
      (Array.isArray(result.media_entities2) && result.media_entities2.length
        ? result.media_entities2
        : legacy.extended_entities && Array.isArray(legacy.extended_entities.media) && legacy.extended_entities.media.length
        ? legacy.extended_entities.media
        : legacy.entities && Array.isArray(legacy.entities.media)
        ? legacy.entities.media
        : []);
    if (!extMedia.length) {
      throw new Error('该推文不包含视频或图片');
    }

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

    if (!media.length) return null;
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
