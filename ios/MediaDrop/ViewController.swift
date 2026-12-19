import UIKit
import WebKit
import Photos

/// 纯原生 iOS 轻量壳 App（WKWebView + NativeBridge）
/// 只需在 GitHub Actions 编译一次 .ipa；后续修改 X/Instagram/TikTok 解析逻辑与 UI
/// 只需修改本地 web/ 目录并通过热更新同步，无需再上 GitHub 重新编译！
final class ViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    private let shellVersion = "1.3.19"
    private let keyBundleVersion = "mediadrop_bundle_version"
    private let keyLiveUrl = "mediadrop_live_url"
    private let defaultUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

    private var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()
        let winBg = UIColor(red: 242/255, green: 242/255, blue: 247/255, alpha: 1)
        view.backgroundColor = winBg

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "MediaDropBridge")

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = winBg
        webView.scrollView.backgroundColor = winBg
        webView.navigationDelegate = self
        view.addSubview(webView)

        loadCurrentBundle()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(onAppBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    @objc private func onAppBecomeActive() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            self?.webView.evaluateJavaScript("window.__onAppResume && window.__onAppResume();", completionHandler: nil)
        }
    }

    private func hotUpdateDir() -> URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        return docs.appendingPathComponent("web_hotupdate", isDirectory: true)
    }

    private func loadCurrentBundle() {
        let defaults = UserDefaults.standard
        if let liveStr = defaults.string(forKey: keyLiveUrl), !liveStr.isEmpty, let url = URL(string: liveStr) {
            webView.load(URLRequest(url: url))
            return
        }
        let hotDir = hotUpdateDir()
        let hotIndex = hotDir.appendingPathComponent("index.html")
        if FileManager.default.fileExists(atPath: hotIndex.path) {
            webView.loadFileURL(hotIndex, allowingReadAccessTo: hotDir)
            return
        }
        if let builtinDir = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true) {
            let builtinIndex = builtinDir.appendingPathComponent("index.html")
            if FileManager.default.fileExists(atPath: builtinIndex.path) {
                webView.loadFileURL(builtinIndex, allowingReadAccessTo: builtinDir)
                return
            }
        }
        webView.loadHTMLString("<h3 style='color:#fff;padding:24px'>未找到内置 web 资源包</h3>", baseURL: nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "MediaDropBridge",
              let raw = message.body as? String,
              let data = raw.data(using: .utf8),
              let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }
        let id = msg["id"] as? String ?? ""
        let action = msg["action"] as? String ?? ""
        let params = msg["params"] as? [String: Any] ?? [:]

        switch action {
        case "getInfo":
            handleGetInfo(id: id)
        case "readClipboard":
            let text = UIPasteboard.general.string ?? ""
            reply(id: id, ok: true, payload: ["text": text])
        case "httpFetch":
            handleHttpFetch(id: id, params: params)
        case "resolveUrl":
            handleResolveUrl(id: id, params: params)
        case "saveMedia":
            handleSaveMedia(id: id, params: params)
        case "applyHotUpdate":
            handleApplyHotUpdate(id: id, params: params)
        case "openLiveUrl":
            handleOpenLiveUrl(id: id, params: params)
        case "resetBuiltin":
            handleResetBuiltin(id: id)
        case "openPlatformLogin":
            handleOpenPlatformLogin(id: id, params: params)
        default:
            reply(id: id, ok: false, payload: "未知原生方法: \(action)")
        }
    }

    private func reply(id: String, ok: Bool, payload: Any) {
        let jsonStr: String
        if let dict = payload as? [String: Any],
           let d = try? JSONSerialization.data(withJSONObject: dict),
           let s = String(data: d, encoding: .utf8) {
            jsonStr = s
        } else if let str = payload as? String,
                  let d = try? JSONSerialization.data(withJSONObject: [str]),
                  let arr = String(data: d, encoding: .utf8),
                  arr.count >= 2 {
            jsonStr = String(arr.dropFirst().dropLast())
        } else {
            jsonStr = "\"\""
        }
        let idData = (try? JSONSerialization.data(withJSONObject: [id])) ?? Data()
        let idArr = String(data: idData, encoding: .utf8) ?? "[\"\"]"
        let quotedId = String(idArr.dropFirst().dropLast())
        let js = "window.__nativeCallback && window.__nativeCallback(\(quotedId),\(ok ? "true" : "false"),\(jsonStr));"
        DispatchQueue.main.async { [weak self] in
            self?.webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func handleGetInfo(id: String) {
        let defaults = UserDefaults.standard
        let hotIndex = hotUpdateDir().appendingPathComponent("index.html")
        let source: String
        let ver: String
        if let live = defaults.string(forKey: keyLiveUrl), !live.isEmpty {
            source = "live"
            ver = "live"
        } else if FileManager.default.fileExists(atPath: hotIndex.path) {
            source = "hotupdate"
            ver = defaults.string(forKey: keyBundleVersion) ?? "hotupdate"
        } else {
            source = "builtin"
            ver = "v\(shellVersion)"
        }
        reply(id: id, ok: true, payload: [
            "platform": "ios",
            "shellVersion": shellVersion,
            "source": source,
            "bundleVersion": ver
        ])
    }

    private func applyHeaders(_ req: inout URLRequest, from headers: [String: Any]?) {
        var hasUA = false
        if let headers = headers {
            for (k, v) in headers {
                let val = String(describing: v)
                if !k.isEmpty && !val.isEmpty {
                    req.setValue(val, forHTTPHeaderField: k)
                    if k.lowercased() == "user-agent" { hasUA = true }
                }
            }
        }
        if !hasUA {
            req.setValue(defaultUA, forHTTPHeaderField: "User-Agent")
        }
    }

    private func handleHttpFetch(id: String, params: [String: Any]) {
        guard let urlStr = params["url"] as? String, let url = URL(string: urlStr) else {
            reply(id: id, ok: false, payload: "无效 URL")
            return
        }
        let method = (params["method"] as? String ?? "GET").uppercased()
        let headers = params["headers"] as? [String: Any]
        let body = params["body"] as? String ?? ""
        let follow = params["followRedirects"] as? Bool ?? true

        var req = URLRequest(url: url, timeoutInterval: 20)
        req.httpMethod = method
        req.httpShouldHandleCookies = false
        applyHeaders(&req, from: headers)
        if method != "GET" && method != "HEAD" {
            req.httpBody = body.data(using: .utf8)
        }

        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieStorage = nil
        cfg.httpCookieAcceptPolicy = .never

        let delegate = RedirectDelegate(
            follow: follow,
            originalHost: url.host?.lowercased() ?? "",
            originalCookie: req.value(forHTTPHeaderField: "Cookie")
        )
        let session = URLSession(configuration: cfg, delegate: delegate, delegateQueue: nil)
        session.dataTask(with: req) { [weak self] data, resp, err in
            defer { session.finishTasksAndInvalidate() }
            if let err = err {
                self?.reply(id: id, ok: false, payload: err.localizedDescription)
                return
            }
            let http = resp as? HTTPURLResponse
            let status = http?.statusCode ?? 0
            let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            let finalUrl = resp?.url?.absoluteString ?? urlStr
            let location = http?.value(forHTTPHeaderField: "Location") ?? ""
            var setCookie = ""
            if let allHeaders = http?.allHeaderFields {
                var cookies: [String] = []
                for (k, v) in allHeaders {
                    if String(describing: k).lowercased() == "set-cookie" {
                        cookies.append(String(describing: v))
                    }
                }
                setCookie = cookies.joined(separator: ", ")
            }
            self?.reply(id: id, ok: true, payload: [
                "status": status,
                "body": text,
                "url": finalUrl,
                "location": location,
                "setCookie": setCookie
            ])
        }.resume()
    }

    private func handleResolveUrl(id: String, params: [String: Any]) {
        guard let urlStr = params["url"] as? String, let url = URL(string: urlStr) else {
            reply(id: id, ok: false, payload: "无效 URL")
            return
        }
        let headers = params["headers"] as? [String: Any]
        var req = URLRequest(url: url, timeoutInterval: 12)
        req.httpMethod = "GET"
        applyHeaders(&req, from: headers)
        let session = URLSession(configuration: .ephemeral)
        session.dataTask(with: req) { [weak self] _, resp, _ in
            defer { session.finishTasksAndInvalidate() }
            let finalUrl = resp?.url?.absoluteString ?? urlStr
            self?.reply(id: id, ok: true, payload: ["url": finalUrl])
        }.resume()
    }

    private func handleSaveMedia(id: String, params: [String: Any]) {
        guard let urlStr = params["url"] as? String, let url = URL(string: urlStr) else {
            reply(id: id, ok: false, payload: "无效媒体 URL")
            return
        }
        let mediaType = (params["mediaType"] as? String ?? "video").lowercased()
        let isImage = mediaType == "image"
        let rawName = params["filename"] as? String ?? "mediadrop_\(Int(Date().timeIntervalSince1970))"
        var safeName = rawName.replacingOccurrences(of: "[\\\\/:*?\"<>|\\r\\n]+", with: "_", options: .regularExpression)
        if isImage && !safeName.lowercased().hasSuffix(".jpg") && !safeName.lowercased().hasSuffix(".png") {
            safeName += ".jpg"
        } else if !isImage && !safeName.lowercased().hasSuffix(".mp4") {
            safeName += ".mp4"
        }
        let headers = params["headers"] as? [String: Any]
        let dest = FileManager.default.temporaryDirectory.appendingPathComponent(safeName)
        try? FileManager.default.removeItem(at: dest)

        let saveDestToPhotos: () -> Void = { [weak self] in
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
                guard status == .authorized || status == .limited else {
                    try? FileManager.default.removeItem(at: dest)
                    self?.reply(id: id, ok: false, payload: "请在系统设置中允许 MediaDrop 访问「照片」")
                    return
                }
                PHPhotoLibrary.shared().performChanges({
                    if isImage {
                        PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: dest)
                    } else {
                        PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: dest)
                    }
                }) { success, saveErr in
                    try? FileManager.default.removeItem(at: dest)
                    if success {
                        self?.reply(id: id, ok: true, payload: ["message": "已保存到系统「照片」相册！"])
                    } else {
                        self?.reply(id: id, ok: false, payload: saveErr?.localizedDescription ?? "写入相册失败")
                    }
                }
            }
        }

        let singleStreamFallback: () -> Void = { [weak self] in
            guard let self = self else { return }
            let cfg = URLSessionConfiguration.ephemeral
            cfg.httpMaximumConnectionsPerHost = 6
            cfg.timeoutIntervalForRequest = 30
            let session = URLSession(configuration: cfg)
            var req = URLRequest(url: url, timeoutInterval: 60)
            req.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
            self.applyHeaders(&req, from: headers)
            session.downloadTask(with: req) { [weak self] tmpUrl, resp, err in
                defer { session.finishTasksAndInvalidate() }
                if let err = err {
                    self?.reply(id: id, ok: false, payload: err.localizedDescription)
                    return
                }
                if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                    self?.reply(id: id, ok: false, payload: "下载失败，官方服务器返回 HTTP \(http.statusCode)")
                    return
                }
                guard let tmpUrl = tmpUrl else {
                    self?.reply(id: id, ok: false, payload: "下载临时文件丢失")
                    return
                }
                do {
                    try? FileManager.default.removeItem(at: dest)
                    try FileManager.default.moveItem(at: tmpUrl, to: dest)
                    saveDestToPhotos()
                } catch {
                    self?.reply(id: id, ok: false, payload: "保存临时文件失败：\(error.localizedDescription)")
                }
            }.resume()
        }

        if isImage {
            singleStreamFallback()
            return
        }

        // 视频优先尝试 4 线程 HTTP Range 并发分段下载（>= 1MB 且官方 CDN 支持 206）
        tryParallelRangeDownload(url: url, headers: headers, dest: dest) { ok in
            if ok {
                saveDestToPhotos()
            } else {
                try? FileManager.default.removeItem(at: dest)
                singleStreamFallback()
            }
        }
    }

    private func tryParallelRangeDownload(url: URL, headers: [String: Any]?, dest: URL, completion: @escaping (Bool) -> Void) {
        let probeCfg = URLSessionConfiguration.ephemeral
        probeCfg.httpMaximumConnectionsPerHost = 6
        probeCfg.timeoutIntervalForRequest = 12
        let probeSession = URLSession(configuration: probeCfg)
        var probeReq = URLRequest(url: url, timeoutInterval: 12)
        probeReq.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        probeReq.setValue("bytes=0-0", forHTTPHeaderField: "Range")
        applyHeaders(&probeReq, from: headers)

        probeSession.dataTask(with: probeReq) { [weak self] _, resp, err in
            defer { probeSession.finishTasksAndInvalidate() }
            guard let self = self,
                  err == nil,
                  let http = resp as? HTTPURLResponse,
                  http.statusCode == 206,
                  let rangeHeader = http.value(forHTTPHeaderField: "Content-Range"),
                  let slashIdx = rangeHeader.lastIndex(of: "/") else {
                completion(false)
                return
            }
            let totalStr = rangeHeader[rangeHeader.index(after: slashIdx)...].trimmingCharacters(in: .whitespaces)
            guard let totalLen = Int64(totalStr), totalLen >= 1024 * 1024 else {
                completion(false)
                return
            }
            let finalUrl = http.url ?? url

            let fm = FileManager.default
            fm.createFile(atPath: dest.path, contents: nil)
            guard let initHandle = try? FileHandle(forWritingTo: dest) else {
                completion(false)
                return
            }
            do {
                try initHandle.truncate(atOffset: UInt64(totalLen))
                try initHandle.close()
            } catch {
                try? initHandle.close()
                completion(false)
                return
            }

            let threads = 4
            let chunkSize = (totalLen + Int64(threads) - 1) / Int64(threads)
            let dlCfg = URLSessionConfiguration.ephemeral
            dlCfg.httpMaximumConnectionsPerHost = 6
            dlCfg.timeoutIntervalForRequest = 45
            let dlSession = URLSession(configuration: dlCfg)

            let group = DispatchGroup()
            let lock = NSLock()
            var failed = false

            for i in 0..<threads {
                let start = Int64(i) * chunkSize
                let end = min(totalLen - 1, start + chunkSize - 1)
                if start > end { continue }

                group.enter()
                var req = URLRequest(url: finalUrl, timeoutInterval: 45)
                req.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
                req.setValue("bytes=\(start)-\(end)", forHTTPHeaderField: "Range")
                self.applyHeaders(&req, from: headers)

                dlSession.downloadTask(with: req) { tmpUrl, r, e in
                    defer { group.leave() }
                    guard e == nil,
                          let h = r as? HTTPURLResponse,
                          h.statusCode == 206 || h.statusCode == 200,
                          let tmpUrl = tmpUrl,
                          let chunkData = try? Data(contentsOf: tmpUrl, options: .mappedIfSafe),
                          Int64(chunkData.count) == (end - start + 1) else {
                        lock.lock(); failed = true; lock.unlock()
                        return
                    }
                    lock.lock()
                    defer { lock.unlock() }
                    if failed { return }
                    guard let fh = try? FileHandle(forWritingTo: dest) else {
                        failed = true
                        return
                    }
                    defer { try? fh.close() }
                    do {
                        try fh.seek(toOffset: UInt64(start))
                        try fh.write(contentsOf: chunkData)
                    } catch {
                        failed = true
                    }
                }.resume()
            }

            group.notify(queue: .global(qos: .userInitiated)) {
                dlSession.finishTasksAndInvalidate()
                let fileSize = (try? fm.attributesOfItem(atPath: dest.path)[.size] as? Int64) ?? 0
                completion(!failed && fileSize == totalLen)
            }
        }.resume()
    }

    private func handleApplyHotUpdate(id: String, params: [String: Any]) {
        guard let baseRaw = params["baseUrl"] as? String else {
            reply(id: id, ok: false, payload: "缺少更新源地址")
            return
        }
        let base = baseRaw.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        guard let manifestUrl = URL(string: "\(base)/manifest.json?t=\(Int(Date().timeIntervalSince1970))") else {
            reply(id: id, ok: false, payload: "无效更新源地址")
            return
        }

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            do {
                let manifestData = try Data(contentsOf: manifestUrl)
                guard let manifest = try JSONSerialization.jsonObject(with: manifestData) as? [String: Any],
                      let files = manifest["files"] as? [String] else {
                    self.reply(id: id, ok: false, payload: "manifest.json 格式无效")
                    return
                }
                let version = manifest["version"] as? String ?? "updated"
                let fm = FileManager.default
                let tmpDir = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
                    .appendingPathComponent("web_hotupdate_tmp", isDirectory: true)
                try? fm.removeItem(at: tmpDir)
                try fm.createDirectory(at: tmpDir, withIntermediateDirectories: true)

                for rawRel in files {
                    let rel = rawRel.replacingOccurrences(of: "^/+", with: "", options: .regularExpression)
                    if rel.contains("..") { continue }
                    guard let fileUrl = URL(string: "\(base)/\(rel)?t=\(Int(Date().timeIntervalSince1970))") else { continue }
                    let content = try Data(contentsOf: fileUrl)
                    let dest = tmpDir.appendingPathComponent(rel)
                    try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try content.write(to: dest)
                }

                let target = self.hotUpdateDir()
                try? fm.removeItem(at: target)
                try fm.moveItem(at: tmpDir, to: target)

                let defaults = UserDefaults.standard
                defaults.set(version, forKey: self.keyBundleVersion)
                defaults.removeObject(forKey: self.keyLiveUrl)

                self.reply(id: id, ok: true, payload: ["message": "热更新成功（\(version)），正在重载..."])
                DispatchQueue.main.async {
                    let types: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
                    WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: .distantPast) {
                        self.loadCurrentBundle()
                    }
                }
            } catch {
                self.reply(id: id, ok: false, payload: "热更新失败：\(error.localizedDescription)")
            }
        }
    }

    private func handleOpenLiveUrl(id: String, params: [String: Any]) {
        guard let urlStr = params["url"] as? String, let url = URL(string: urlStr) else {
            reply(id: id, ok: false, payload: "无效 URL")
            return
        }
        UserDefaults.standard.set(urlStr, forKey: keyLiveUrl)
        reply(id: id, ok: true, payload: ["ok": true])
        DispatchQueue.main.async { [weak self] in
            self?.webView.load(URLRequest(url: url))
        }
    }

    private func handleResetBuiltin(id: String) {
        try? FileManager.default.removeItem(at: hotUpdateDir())
        let defaults = UserDefaults.standard
        defaults.removeObject(forKey: keyBundleVersion)
        defaults.removeObject(forKey: keyLiveUrl)
        reply(id: id, ok: true, payload: ["ok": true])
        DispatchQueue.main.async { [weak self] in
            self?.loadCurrentBundle()
        }
    }

    private func handleOpenPlatformLogin(id: String, params: [String: Any]) {
        let rawPlatform = (params["platform"] as? String ?? "instagram").lowercased()
        let platform: String
        let loginUrlStr: String
        let cookieDomain: String
        let title: String
        if rawPlatform == "x" {
            platform = "x"
            loginUrlStr = "https://x.com/i/flow/login"
            cookieDomain = "x.com"
            title = "登录 X 官方账号"
        } else if rawPlatform == "tiktok" {
            platform = "tiktok"
            loginUrlStr = "https://www.tiktok.com/login"
            cookieDomain = "tiktok.com"
            title = "登录 TikTok 官方账号"
        } else {
            platform = "instagram"
            loginUrlStr = "https://www.instagram.com/accounts/login/"
            cookieDomain = "instagram.com"
            title = "登录 Instagram 官方账号"
        }
        reply(id: id, ok: true, payload: ["ok": true])

        DispatchQueue.main.async { [weak self] in
            guard let self = self, let url = URL(string: loginUrlStr) else { return }
            let loginVC = PlatformLoginViewController(title: title, url: url, domain: cookieDomain) { cookie in
                let valid = hasValidPlatformCookie(domain: cookieDomain, cookie: cookie)
                let payload = valid ? cookie : ""
                let data = (try? JSONSerialization.data(withJSONObject: [payload])) ?? Data()
                let arr = String(data: data, encoding: .utf8) ?? "[\"\"]"
                let quotedCookie = String(arr.dropFirst().dropLast())
                let js = "window.__onPlatformCookie && window.__onPlatformCookie('\(platform)',\(quotedCookie));"
                self.webView.evaluateJavaScript(js, completionHandler: nil)
            }
            let nav = UINavigationController(rootViewController: loginVC)
            nav.modalPresentationStyle = .fullScreen
            self.present(nav, animated: true)
        }
    }
}

private func hasValidPlatformCookie(domain: String, cookie: String, allowPartial: Bool = true) -> Bool {
    if domain.contains("instagram") {
        return cookie.contains("sessionid=")
    }
    if domain.contains("tiktok") {
        if cookie.contains("sessionid=")
            || cookie.contains("sessionid_ss=")
            || cookie.contains("sid_tt=") {
            return true
        }
        return allowPartial && cookie.contains("sid_guard=")
    }
    if domain.contains("x.com") {
        return cookie.contains("auth_token=") && cookie.contains("ct0=")
    }
    return false
}

private func matchesPlatformCookieDomain(_ cookieDomain: String, targetDomain: String) -> Bool {
    let d = cookieDomain.lowercased()
    if targetDomain.contains("x.com") {
        return d.contains("x.com") || d.contains("twitter.com")
    }
    return d.contains(targetDomain.lowercased())
}

private func buildCookieString(from cookies: [HTTPCookie], targetDomain: String) -> String {
    let now = Date()
    let hostPref = targetDomain.lowercased()
    let filtered = cookies.filter { c in
        guard matchesPlatformCookieDomain(c.domain, targetDomain: targetDomain) else { return false }
        guard !c.name.isEmpty && !c.value.isEmpty else { return false }
        if let exp = c.expiresDate, exp <= now { return false }
        return true
    }
    // 优先保留主域（如 www.tiktok.com / .tiktok.com）及较晚过期的同名 Cookie，避免被过期子域覆盖
    let sorted = filtered.sorted { a, b in
        func score(_ c: HTTPCookie) -> Int {
            let d = c.domain.lowercased()
            if d == "www.\(hostPref)" { return 3 }
            if d == ".\(hostPref)" || d == hostPref { return 2 }
            return 1
        }
        let sa = score(a)
        let sb = score(b)
        if sa != sb { return sa < sb }
        let ta = a.expiresDate?.timeIntervalSince1970 ?? 0
        let tb = b.expiresDate?.timeIntervalSince1970 ?? 0
        return ta < tb
    }
    var dict: [String: String] = [:]
    var order: [String] = []
    for c in sorted {
        if dict[c.name] == nil { order.append(c.name) }
        dict[c.name] = c.value
    }
    return order.compactMap { k in dict[k].map { "\(k)=\($0)" } }.joined(separator: "; ")
}

private final class PlatformLoginViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private let targetUrl: URL
    private let domain: String
    private let onDone: (String) -> Void
    private var loginWebView: WKWebView!
    private var popupWebView: WKWebView?
    private var spinner: UIActivityIndicatorView!
    private var errorLabel: UILabel!
    private var pollTimer: Timer?
    private var didClose = false
    private var autoScheduled = false

    init(title: String, url: URL, domain: String, onDone: @escaping (String) -> Void) {
        self.targetUrl = url
        self.domain = domain
        self.onDone = onDone
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    required init?(coder: NSCoder) { fatalError() }

    deinit {
        pollTimer?.invalidate()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        navigationItem.leftBarButtonItem = UIBarButtonItem(title: "取消", style: .plain, target: self, action: #selector(cancelTapped))
        let doneBtn = UIBarButtonItem(title: "完成并保存", style: .done, target: self, action: #selector(doneTapped))
        let reloadBtn = UIBarButtonItem(barButtonSystemItem: .refresh, target: self, action: #selector(reloadTapped))
        navigationItem.rightBarButtonItems = [doneBtn, reloadBtn]

        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        cfg.allowsInlineMediaPlayback = true
        cfg.preferences.javaScriptEnabled = true
        cfg.preferences.javaScriptCanOpenWindowsAutomatically = true

        // 保留系统真实 WKWebView / Safari UA，不清空已有 Cookie，降低风控概率
        loginWebView = WKWebView(frame: view.bounds, configuration: cfg)
        loginWebView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        loginWebView.navigationDelegate = self
        loginWebView.uiDelegate = self
        loginWebView.backgroundColor = .systemBackground
        view.addSubview(loginWebView)

        spinner = UIActivityIndicatorView(style: .medium)
        spinner.hidesWhenStopped = true
        spinner.center = view.center
        spinner.autoresizingMask = [.flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin]
        view.addSubview(spinner)

        errorLabel = UILabel()
        errorLabel.numberOfLines = 0
        errorLabel.textAlignment = .center
        errorLabel.font = .systemFont(ofSize: 14, weight: .medium)
        errorLabel.textColor = .white
        errorLabel.backgroundColor = UIColor.systemRed.withAlphaComponent(0.9)
        errorLabel.isHidden = true
        errorLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(errorLabel)
        NSLayoutConstraint.activate([
            errorLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            errorLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            errorLabel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            errorLabel.heightAnchor.constraint(greaterThanOrEqualToConstant: 40)
        ])

        startLoad()
        startCookiePolling()
    }

    private func showError(_ text: String) {
        DispatchQueue.main.async { [weak self] in
            self?.errorLabel.text = "  \(text)  "
            self?.errorLabel.isHidden = false
            self?.spinner.stopAnimating()
        }
    }

    private func hideError() {
        DispatchQueue.main.async { [weak self] in
            self?.errorLabel.isHidden = true
        }
    }

    private func startLoad() {
        hideError()
        spinner.startAnimating()
        var req = URLRequest(url: targetUrl, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        req.setValue("zh-CN,zh-Hans;q=0.9,en;q=0.8", forHTTPHeaderField: "Accept-Language")
        loginWebView.load(req)
    }

    private func startCookiePolling() {
        pollTimer?.invalidate()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            self?.checkCookieAndAutoClose()
        }
    }

    private func closePopupWebView() {
        if let pw = popupWebView {
            pw.stopLoading()
            pw.removeFromSuperview()
            popupWebView = nil
        }
    }

    private func checkCookieAndAutoClose() {
        guard !didClose, !autoScheduled else { return }
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self = self, !self.didClose, !self.autoScheduled else { return }
            let str = buildCookieString(from: cookies, targetDomain: self.domain)
            if hasValidPlatformCookie(domain: self.domain, cookie: str, allowPartial: false) {
                self.autoScheduled = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                    self.captureCookiesAndDismiss()
                }
            }
        }
    }

    @objc private func reloadTapped() {
        closePopupWebView()
        startLoad()
    }

    @objc private func cancelTapped() {
        didClose = true
        pollTimer?.invalidate()
        closePopupWebView()
        dismiss(animated: true)
    }

    @objc private func doneTapped() {
        captureCookiesAndDismiss()
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil {
            closePopupWebView()
            let pw = WKWebView(frame: view.bounds, configuration: configuration)
            pw.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            pw.navigationDelegate = self
            pw.uiDelegate = self
            pw.backgroundColor = .systemBackground
            view.insertSubview(pw, belowSubview: spinner)
            popupWebView = pw
            return pw
        }
        return nil
    }

    func webViewDidClose(_ webView: WKWebView) {
        if webView == popupWebView {
            closePopupWebView()
            checkCookieAndAutoClose()
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let scheme = navigationAction.request.url?.scheme?.lowercased(), scheme != "http" && scheme != "https" {
            checkCookieAndAutoClose()
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if navigationResponse.isForMainFrame, let http = navigationResponse.response as? HTTPURLResponse, http.statusCode >= 400 {
            if http.statusCode == 429 {
                showError("官方页面限流 (HTTP 429)，可切换节点或右上角刷新重试")
            } else {
                showError("加载失败 (HTTP \(http.statusCode))")
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        spinner.startAnimating()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let nsErr = error as NSError
        if nsErr.code == NSURLErrorCancelled { return }
        showError("页面错误：\(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsErr = error as NSError
        if nsErr.code == NSURLErrorCancelled { return }
        showError("无法连接：\(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        spinner.stopAnimating()
        checkCookieAndAutoClose()
    }

    private func captureCookiesAndDismiss() {
        guard !didClose else { return }
        didClose = true
        pollTimer?.invalidate()
        closePopupWebView()
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self = self else { return }
            let str = buildCookieString(from: cookies, targetDomain: self.domain)
            DispatchQueue.main.async {
                self.dismiss(animated: true) {
                    self.onDone(str)
                }
            }
        }
    }
}

private func sharesCookieDomain(_ hostA: String, _ hostB: String) -> Bool {
    let a = hostA.lowercased()
    let b = hostB.lowercased()
    if a.isEmpty || b.isEmpty { return false }
    if a == b { return true }
    for root in ["tiktok.com", "instagram.com", "x.com", "twitter.com"] {
        if (a == root || a.hasSuffix(".\(root)")) && (b == root || b.hasSuffix(".\(root)")) {
            return true
        }
    }
    return false
}

private final class RedirectDelegate: NSObject, URLSessionTaskDelegate {
    private let follow: Bool
    private let originalHost: String
    private let originalCookie: String?

    init(follow: Bool, originalHost: String = "", originalCookie: String? = nil) {
        self.follow = follow
        self.originalHost = originalHost
        self.originalCookie = originalCookie
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        guard follow else {
            completionHandler(nil)
            return
        }
        var nextReq = request
        nextReq.httpShouldHandleCookies = false
        let nextHost = nextReq.url?.host?.lowercased() ?? ""
        if sharesCookieDomain(originalHost, nextHost) {
            if let cookie = originalCookie, !cookie.isEmpty, nextReq.value(forHTTPHeaderField: "Cookie") == nil {
                nextReq.setValue(cookie, forHTTPHeaderField: "Cookie")
            }
        } else {
            nextReq.setValue(nil, forHTTPHeaderField: "Cookie")
        }
        completionHandler(nextReq)
    }
}
