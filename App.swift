import Cocoa
import WebKit
import UniformTypeIdentifiers

// The name, bundle id and port come from app.json, through Info.plist.
let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Play Room"
let controlPort = Bundle.main.object(forInfoDictionaryKey: "ControlPort") as? Int ?? 8776

final class ControllerLayout: NSView {
    let picture: NSView
    let controls: NSView
    var videoShown = false { didSet { needsLayout=true;layoutSubtreeIfNeeded() } }
    init(picture:NSView,controls:NSView) {
        self.picture=picture;self.controls=controls
        super.init(frame:.zero)
        addSubview(picture);addSubview(controls)
        autoresizingMask=[.width,.height]
    }
    required init?(coder:NSCoder) { fatalError() }
    override func layout() {
        super.layout()
        let controlHeight=videoShown ? min(270,bounds.height) : bounds.height
        controls.frame=NSRect(x:0,y:0,width:bounds.width,height:controlHeight)
        picture.frame=NSRect(x:0,y:controlHeight,width:bounds.width,height:max(0,bounds.height-controlHeight))
        picture.isHidden = !videoShown
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var status: NSStatusItem!
    var activity: NSObjectProtocol?
    var controlProcess: Process?
    var pageReady = false
    var connecting = false
    let video = NativeVideo()
    var readingVideo = false, videoTicks = 0
    let audio = LocalAudio()
    let decks = DeckAudio()
    var mixFrame: NSRect?
    var mixState: [String:Any]?
    var readingAudio = false, audioTicks = 0, macPlays = false
    let keys = MediaKeys()
    var layout: ControllerLayout!
    var controllerFrame: NSRect?
    var videoFrame: NSRect?
    let support = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/\(appName)")
    var runtime: [String: Any]? { guard let data = try? Data(contentsOf: support.appendingPathComponent("runtime.json")) else { return nil }; return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] }
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        if let url = Bundle.main.url(forResource: "AppIcon3D", withExtension: "png") ?? Bundle.main.url(forResource: "AppIcon", withExtension: "icns"),
           let icon = NSImage(contentsOf: url) {
            NSApp.applicationIconImage = icon
            let tileView = NSImageView(frame: NSRect(x: 0, y: 0, width: 128, height: 128))
            tileView.image = icon
            tileView.imageScaling = .scaleProportionallyUpOrDown
            tileView.wantsLayer = true
            tileView.layer?.backgroundColor = NSColor.clear.cgColor
            NSApp.dockTile.contentView = tileView
            NSApp.dockTile.display()
        }
        try? FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
        makeMenu()
        video.onToggleAudio = { [weak self] in self?.toggle() }
        video.onVisibility = { [weak self] visible in self?.setVideoLayout(visible) }
        video.onChange = { [weak self] state in
            guard let self=self else { return }
            if let data=try? JSONSerialization.data(withJSONObject:state),let json=String(data:data,encoding:.utf8) {
                self.web?.evaluateJavaScript("window.nativeVideoChanged?.(\(json))",completionHandler:nil)
            }
            self.api("/api/action",data:state.merging(["action":"nativeVideoStatus"],uniquingKeysWith:{_,new in new}))
        }
        let content = WKUserContentController(); content.add(self, name: "native")
        let config = WKWebViewConfiguration(); config.userContentController = content
        web = WKWebView(frame: .zero, configuration: config); web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 440, height: 760), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = appName; window.minSize = NSSize(width: 390, height: 650); window.maxSize = NSSize(width: 10000, height: 10000)
        window.backgroundColor = NSColor(srgbRed: 11/255, green: 11/255, blue: 11/255, alpha: 1); window.titlebarAppearsTransparent = true
        layout=ControllerLayout(picture:video.surface,controls:web)
        window.appearance = NSAppearance(named: .darkAqua); window.contentView = layout
        window.delegate=self
        window.isReleasedWhenClosed = false; window.setFrameAutosaveName("PlayRoomWindow"); window.center()
        window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        status.button?.image = NSImage(systemSymbolName: "hifispeaker.fill", accessibilityDescription: appName)
        let menu = NSMenu()
        menu.addItem(withTitle: "Open \(appName)", action: #selector(show), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Play / Pause", action: #selector(toggle), keyEquivalent: "")
        menu.addItem(withTitle: "Volume Up", action: #selector(louder), keyEquivalent: "")
        menu.addItem(withTitle: "Volume Down", action: #selector(quieter), keyEquivalent: "")
        menu.addItem(withTitle: "Reconnect", action: #selector(reconnect), keyEquivalent: "")
        menu.addItem(.separator()); menu.addItem(withTitle: "Quit \(appName)", action: #selector(quit), keyEquivalent: "q")
        for item in menu.items { item.target = self }; status.menu = menu
        decks.report = { [weak self] generation, seconds, ended in
            guard let self = self else { return }
            self.mixState?["position"] = seconds
            self.mixState?["playing"] = !ended
            self.mixState?["updated"] = Date().timeIntervalSince1970
            self.web.evaluateJavaScript("window.mixClock?.(\(generation),\(seconds),\(ended))", completionHandler:nil)
        }
        keys.send = { [weak self] action in self?.act(action) }
        ensureServices()
        loadWhenReady(attempt: 0)
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.updateActivity() }
        Timer.scheduledTimer(withTimeInterval: 0.75, repeats: true) { [weak self] _ in self?.updateVideo() }
        Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.updateAudio() }
    }
    func makeMenu() {
        let main = NSMenu(); let appItem = NSMenuItem(); let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About \(appName)", action: #selector(about), keyEquivalent: "").target = self
        appMenu.addItem(.separator()); appMenu.addItem(withTitle: "Settings…", action: #selector(settings), keyEquivalent: ",").target = self
        appMenu.addItem(.separator()); appMenu.addItem(withTitle: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(quit), keyEquivalent: "q").target = self
        appItem.submenu = appMenu; main.addItem(appItem)
        let editItem = NSMenuItem(); let edit = NSMenu(title: "Edit")
        for (name, selector, key) in [("Cut", "cut:", "x"),("Copy", "copy:", "c"),("Paste", "paste:", "v"),("Select All", "selectAll:", "a")] { edit.addItem(withTitle: name, action: Selector(selector), keyEquivalent: key) }
        editItem.submenu = edit; main.addItem(editItem); NSApp.mainMenu = main
        let viewItem=NSMenuItem();let viewMenu=NSMenu(title:"View")
        let videoItem=viewMenu.addItem(withTitle:"Show / Hide Video",action:#selector(toggleVideo),keyEquivalent:"v")
        videoItem.keyEquivalentModifierMask=[.command,.shift];videoItem.target=self
        viewItem.submenu=viewMenu;main.addItem(viewItem)
    }
    func ensureServices() {
        // The installed audio helper keeps music playing after the app quits.
        do {
            let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/launchctl")
            p.arguments = ["kickstart", "gui/\(getuid())/\(Bundle.main.bundleIdentifier ?? "").media"]
            p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice; try? p.run()
        }
    }
    func startControl() {
        guard controlProcess?.isRunning != true else { return }
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        p.arguments = [Bundle.main.resourceURL!.appendingPathComponent("service/server.py").path]
        p.environment = ProcessInfo.processInfo.environment.merging(["PATH":"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"], uniquingKeysWith: { _, new in new })
        let log = support.appendingPathComponent("control.log")
        if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
        if let handle = try? FileHandle(forWritingTo: log) { handle.seekToEndOfFile(); p.standardOutput = handle; p.standardError = handle }
        try? p.run(); controlProcess = p
    }
    func applicationWillTerminate(_ notification: Notification) { video.player.pause(); audio.player.pause(); decks.stop(); controlProcess?.terminate() }
    func setVideoLayout(_ visible:Bool) {
        guard layout != nil,layout.videoShown != visible else { return }
        if !window.styleMask.contains(.fullScreen) {
            if visible {
                controllerFrame=window.frame
                let screen=window.screen?.visibleFrame ?? NSScreen.main!.visibleFrame
                let width=min(960,screen.width)
                let height=min(width*9/16+298,screen.height)
                let frame=videoFrame ?? NSRect(x:min(max(screen.minX,window.frame.midX-width/2),screen.maxX-width),y:min(max(screen.minY,window.frame.maxY-height),screen.maxY-height),width:width,height:height)
                window.minSize=NSSize(width:640,height:480);window.maxSize=NSSize(width:10000,height:10000)
                window.setFrame(frame,display:true,animate:false)
            } else {
                videoFrame=window.frame
                window.minSize=NSSize(width:390,height:650);window.maxSize=NSSize(width:10000,height:10000)
                if let frame=controllerFrame { window.setFrame(frame,display:true,animate:false) }
            }
        }
        layout.videoShown=visible
        web.evaluateJavaScript("window.setVideoLayout?.(\(visible ? "true" : "false"))",completionHandler:nil)
        if !visible { window.makeFirstResponder(web) }
    }
    func windowWillClose(_ notification:Notification) {
        video.hide()
        if mixFrame != nil {
            stopMix()
            web.evaluateJavaScript("window.mixCommand?.({action:'pause'})",completionHandler:nil)
        }
    }
    func stopMix() {
        decks.stop()
        mixState?["playing"] = false
    }
    func mixLayout(_ open: Bool) {
        guard open != (mixFrame != nil) else { return }
        if open {
            if layout.videoShown { video.hide() }
            mixFrame = window.frame
            window.appearance = NSAppearance(named:.darkAqua)
            window.backgroundColor = NSColor(srgbRed:11/255,green:11/255,blue:11/255,alpha:1)
            if !window.styleMask.contains(.fullScreen), let area = window.screen?.visibleFrame {
                let w = min(area.width,max(1160,window.frame.width))
                let h = min(area.height,max(850,window.frame.height))
                let frame = NSRect(x:min(max(area.minX,window.frame.midX-w/2),area.maxX-w),
                                   y:min(max(area.minY,window.frame.midY-h/2),area.maxY-h),width:w,height:h)
                window.setFrame(frame,display:true,animate:false)
            }
        } else {
            stopMix()
            mixState = nil
            window.appearance = NSAppearance(named:.darkAqua)
            window.backgroundColor = NSColor(srgbRed:11/255,green:11/255,blue:11/255,alpha:1)
            if let frame = mixFrame, !window.styleMask.contains(.fullScreen) { window.setFrame(frame,display:true,animate:false) }
            mixFrame = nil
            updateActivity()
        }
    }
    func mixCommand(_ message: [String:Any]) {
        if let raw = try? JSONSerialization.data(withJSONObject:message), let json = String(data:raw,encoding:.utf8) {
            web.evaluateJavaScript("window.mixCommand?.(\(json))", completionHandler:nil)
        }
    }
    @objc func toggleVideo() { guard mixFrame == nil else { return }; video.toggle(); videoTicks = 2; updateVideo() }
    func updateVideo() {
        // Often while a picture is showing, now and then otherwise.
        videoTicks += 1
        guard !readingVideo, video.desiredVisible || videoTicks % 3 == 0 else { return }
        readingVideo=true
        api("/api/video" + (video.desiredVisible ? "?prepare=1" : "")) { [weak self] sample in
            DispatchQueue.main.async {
                guard let self=self else { return };self.readingVideo=false
                if let sample=sample { self.video.consume(sample);self.video.publish() }
                else { self.video.unavailable() }
            }
        }
    }
    func updateAudio(now: Bool = false) {
        // With no Sonos nearby this Mac is the speaker: report where the player is, hear what to do.
        // Four times a second while it plays here; every two seconds otherwise, to let the Mac rest.
        audioTicks += 1
        guard now || !readingAudio && (macPlays || audioTicks % 8 == 0) else { return }
        readingAudio=true
        api("/api/action",data:audio.status) { [weak self] want in
            DispatchQueue.main.async {
                guard let self=self else { return };self.readingAudio=false
                if let want=want { self.macPlays = want["active"] as? Bool == true; self.audio.apply(want) }
            }
        }
    }
    func loadWhenReady(attempt: Int) {
        if attempt == 0 { if connecting { return }; connecting = true }
        guard attempt < 30 else { connecting = false; web.loadHTMLString("<body style='background:#0b0b0b;color:#ececec;font:13px ui-monospace,Menlo,monospace;padding:35px'>\(appName) could not start.<br><br>Quit and reopen the app to try again.</body>", baseURL: nil); return }
        api("/api/state") { [weak self] result in
            guard let self = self else { return }
            DispatchQueue.main.async {
                if result != nil, let token = self.runtime?["token"] as? String {
                    self.connecting = false
                    if self.pageReady, let data = try? JSONSerialization.data(withJSONObject: [token]), let encoded = String(data: data, encoding: .utf8) {
                        self.web.evaluateJavaScript("window.reconnectControl(\(encoded)[0])", completionHandler: nil)
                    } else {
                        self.web.load(URLRequest(url: URL(string: "http://127.0.0.1:\(controlPort)/#\(token)")!))
                    }
                } else { self.startControl(); DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.loadWhenReady(attempt: attempt + 1) } }
            }
        }
    }
    func api(_ path: String, data: [String: Any]? = nil, completion: @escaping ([String: Any]?) -> Void = { _ in }) {
        guard let token = runtime?["token"] as? String else { completion(nil); return }
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(controlPort)\(path)")!); request.timeoutInterval = 5
        request.setValue(token, forHTTPHeaderField: "X-Playroom-Token")
        if let data = data { request.httpMethod = "POST"; request.httpBody = try? JSONSerialization.data(withJSONObject: data); request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        URLSession.shared.dataTask(with: request) { data, response, _ in
            guard let data = data, (response as? HTTPURLResponse)?.statusCode == 200 else { completion(nil); return }
            completion((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])
        }.resume()
    }
    /// A control pressed outside the page: do it, and let the sound, the page and Control Center follow at once.
    func act(_ action: [String: Any]) {
        if mixFrame != nil && mixState != nil { mixCommand(action); return }
        let name = action["action"] as? String ?? ""; keys.asked()
        web.evaluateJavaScript("window.controlled?.('\(name)',false)", completionHandler: nil)
        api("/api/action", data: action) { [weak self] _ in DispatchQueue.main.async {
            guard let self = self else { return }
            self.keys.answered(); self.acted()
            self.web.evaluateJavaScript("window.controlled?.('\(name)',true)", completionHandler: nil)
        } }
    }
    func acted() {
        updateAudio(now: true); updateActivity()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in self?.updateActivity() }   // a new track takes a moment
    }
    func updateActivity() {
        let press = keys.press
        api("/api/state") { [weak self] state in DispatchQueue.main.async {
            guard let self = self else { return }; if state == nil { self.startControl(); self.loadWhenReady(attempt: 0) }; let playing = state?["playing"] as? Bool == true && state?["connected"] as? Bool == true
            if press == self.keys.press { self.keys.update(self.mixState ?? state) }   // otherwise it was read before a press
            if (playing || self.decks.active) && self.activity == nil { self.activity = ProcessInfo.processInfo.beginActivity(options: [.idleSystemSleepDisabled], reason: "Playing local music") }
            if !playing && !self.decks.active, let activity = self.activity { ProcessInfo.processInfo.endActivity(activity); self.activity = nil }
        } }
    }
    @objc func about() {
        var options: [NSApplication.AboutPanelOptionKey: Any] = [:]
        if let url = Bundle.main.url(forResource: "AppIcon3D", withExtension: "png") ?? Bundle.main.url(forResource: "AppIcon", withExtension: "icns"), let icon = NSImage(contentsOf: url) {
            options[.applicationIcon] = icon
        }
        NSApp.orderFrontStandardAboutPanel(options: options)
    }
    @objc func settings() { show(); web.evaluateJavaScript("window.openSettings?.()", completionHandler: nil) }
    @objc func show() { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true) }
    @objc func toggle() { if mixFrame != nil { mixCommand(["action":"toggle"]);return }; api("/api/state") { [weak self] s in guard let s = s else { return }; DispatchQueue.main.async { self?.act(["action": s["playing"] as? Bool == true ? "pause" : "play"]) } } }
    func volume(_ change: Int) { if mixFrame != nil { mixCommand(["action":"volume","delta":change]);return }; api("/api/state") { [weak self] s in guard let v = s?["volume"] as? Int else { return }; self?.api("/api/action", data: ["action":"volume", "value": max(0,min(100,v+change))]) } }
    @objc func louder() { volume(2) }
    @objc func quieter() { volume(-2) }
    @objc func reconnect() { ensureServices(); api("/api/action", data: ["action":"reconnect"]); loadWhenReady(attempt: 0) }
    @objc func quit() { NSApp.terminate(nil) }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { show(); return true }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "127.0.0.1", let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        if action.hasPrefix("mix") {
            guard web.url?.path == "/mix.html", message.frameInfo.securityOrigin.port == controlPort else { return }
            if action == "mixOpen" { mixLayout(true) }
            if action == "mixStop" { stopMix() }
            if action == "mixVolume", let gain = body["volume"] as? Double { decks.level = Float(min(1,max(0,gain))) }
            if action == "mixControl" { decks.control(body) }
            if action == "mixStart", let generation = body["generation"] as? Int {
                do {
                    guard audio.player.rate == 0 else { throw MixFailure.invalidPlan }
                    mixState = ["source":"localmix","connected":true,"playing":true,"title":body["title"] as? String ?? "Mix",
                                "artist":appName,"duration":body["duration"] as? Double ?? 0]
                    try decks.start(body,directory:support.appendingPathComponent("mix-audio",isDirectory:true))
                    keys.update(mixState)
                } catch {
                    stopMix()
                    mixState = nil
                    web.evaluateJavaScript("window.mixFailed?.(\(generation))",completionHandler:nil)
                }
            }
            return
        }
        if action == "reconnect" { ensureServices(); startControl(); loadWhenReady(attempt: 0) }
        if action == "acted" { acted() }
        if action == "pin" { window.level = body["value"] as? Bool == true ? .floating : .normal }
        if action == "toggleVideo" { toggleVideo() }
        if action == "showVideo" { video.show();videoTicks = 2;updateVideo() }
        if action == "hideVideo" { video.hide() }
        if action == "folder" {
            let panel = NSOpenPanel(); panel.canChooseFiles = false; panel.canChooseDirectories = true; panel.allowsMultipleSelection = false; panel.prompt = "Add music folder"
            panel.beginSheetModal(for: window) { response in
                if response == .OK, let path = panel.url?.path, let data = try? JSONSerialization.data(withJSONObject: [path]), let encoded = String(data: data, encoding: .utf8) { self.web.evaluateJavaScript("window.addMusicFolder(\(encoded)[0])", completionHandler: nil) }
            }
        }
        if action == "blueprint" {
            let panel = NSOpenPanel(); panel.canChooseFiles = true; panel.canChooseDirectories = false; panel.allowsMultipleSelection = false; panel.allowedContentTypes = [.json]; panel.prompt = "Import blueprint"
            panel.beginSheetModal(for: window) { response in
                guard response == .OK, let url = panel.url, let text = try? String(contentsOf: url, encoding: .utf8), text.utf8.count < 1_000_000,
                      let data = try? JSONSerialization.data(withJSONObject: [text]), let encoded = String(data: data, encoding: .utf8) else { return }
                self.web.evaluateJavaScript("window.importBlueprint(\(encoded)[0])", completionHandler: nil)
            }
        }
        if action == "saveBlueprint", let text = body["text"] as? String, text.utf8.count < 1_000_000 {
            let panel = NSSavePanel(); panel.allowedContentTypes = [.json]; panel.nameFieldStringValue = (body["name"] as? String) ?? "home.blueprint.json"; panel.prompt = "Export"
            panel.beginSheetModal(for: window) { response in
                if response == .OK, let url = panel.url { try? text.write(to: url, atomically: true, encoding: .utf8) }
            }
        }
        if action == "openData" { NSWorkspace.shared.open(support) }   // always our own folder; the page cannot name one
        if action == "localNetworkSettings", let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork") { NSWorkspace.shared.open(url) }
        if action == "copyTrackText", let text = body["text"] as? String, text.utf8.count <= 32768 {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        }
        if action == "showTrackClip", let name = body["name"] as? String,
           name.range(of: #"^moment-[a-f0-9]{16}\.wav$"#, options: .regularExpression) != nil {
            let file = support.appendingPathComponent("Track ID/Clips").appendingPathComponent(name)
            NSWorkspace.shared.activateFileViewerSelecting([file])
        }
        if action == "openURL", let value = body["url"] as? String, let url = URL(string: value), url.scheme == "https",
           ["support.sonos.com", "spotify.com", "www.spotify.com", "accounts.spotify.com",
            "open.spotify.com", "music.apple.com", "www.beatport.com", "bandcamp.com", "musicbrainz.org"].contains(url.host ?? "") {
            NSWorkspace.shared.open(url)
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard web.url?.host == "127.0.0.1" else { return }   // not the "could not start" page
        mixLayout(webView.url?.path == "/mix.html")
        pageReady = true
        web.evaluateJavaScript("window.setVideoLayout?.(\(layout.videoShown ? "true" : "false"))",completionHandler:nil)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { mixLayout(false); pageReady = false; loadWhenReady(attempt: 0) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { pageReady = false; loadWhenReady(attempt: 0) }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.absoluteString == "about:blank" { decisionHandler(.allow); return }   // our own "could not start" page
        decisionHandler(url.host == "127.0.0.1" && url.port == controlPort ? .allow : .cancel)
    }
}
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
