import AVFoundation

// This Mac as the speaker when no Sonos is nearby: sound goes to whatever output macOS is
// using (AirPods, headphones, the built-in speakers). The controller decides what should
// play (local.py); this player does it and reports where it is. The video player stays silent.
final class LocalAudio {
    let player = AVPlayer()
    var load = 0, seek = 0, ended = false
    var finish: NSObjectProtocol?

    init() {
        finish = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: nil, queue: .main) { [weak self] note in
            guard let self = self, note.object as? AVPlayerItem === self.player.currentItem else { return }
            self.ended = true
        }
    }
    var status: [String:Any] {
        let position = player.currentTime().seconds, duration = player.currentItem?.duration.seconds ?? 0
        return ["action":"localAudio","load":load,"seek":seek,"ended":ended,"playing":player.timeControlStatus == .playing,
                "position":position.isFinite ? position : 0,"duration":duration.isFinite ? duration : 0]
    }
    func apply(_ want: [String:Any]) {
        guard want["active"] as? Bool == true, let path = want["path"] as? String, !path.isEmpty else { player.pause(); return }
        let wantLoad = want["load"] as? Int ?? 0, wantSeek = want["seek"] as? Int ?? 0
        let target = CMTime(seconds: want["target"] as? Double ?? 0, preferredTimescale: 600)
        if wantLoad != load {
            load = wantLoad; seek = wantSeek; ended = false
            player.replaceCurrentItem(with: AVPlayerItem(url: URL(fileURLWithPath: path)))
            if target.seconds > 0 { player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) }
        } else if wantSeek != seek {
            seek = wantSeek; ended = false
            player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero)
        }
        player.volume = Float(want["volume"] as? Int ?? 100) / 100
        player.isMuted = want["muted"] as? Bool == true
        let playing = want["playing"] as? Bool == true && !ended
        if playing && player.rate == 0 { player.play() }
        else if !playing && player.rate != 0 { player.pause() }
    }
}

// The Mix page has a separate, local-only output. A single source node renders
// both decks against one sample counter. A suspended web view cannot stop a fade.
// Input is limited to this app's private stereo 44.1 kHz PCM cache.
enum MixFailure: Error { case invalidPlan, missingAudio }

struct DeckControl {
    var gain: Float? = nil
    var cut: Float? = nil
    var mid: Float? = nil
    var high: Float? = nil
    var tempo: Float? = nil
}

final class MixVoice {
    static let sampleRate = 44_100.0
    static let kLow: Float = 0.02532   // one-pole LP at 180 Hz
    static let kTop: Float = Float(1 - exp(-2 * Double.pi * 2500 / 44_100))   // one-pole LP at 2.5 kHz
    struct Point {
        let frame: Int
        let gain: Float
        let cut: Float
    }
    let start, end: Int
    let sourceStart, rate: Double
    let audio: NSData
    let pcm: UnsafePointer<Int16>
    let frames: Int
    let envelope: [Point]
    let channel: Int
    private var segment = 0
    private var lowL: Float = 0
    private var lowR: Float = 0
    private var topL: Float = 0
    private var topR: Float = 0
    private var gainState: Float?
    private var cutState: Float?
    private var midState: Float?
    private var highState: Float?
    private var rateState: Double?
    private var sourcePosition: Double?

    init(_ row: [String:Any], directory: URL) throws {
        guard let key = row["key"] as? String, key.utf8.count == 32,
              key.allSatisfy({ $0.isASCII && $0.isHexDigit }),
              let channel = row["channel"] as? Int, (0...1).contains(channel),
              let speed = row["rate"] as? Double, (0.75...1.35).contains(speed),
              let offset = row["offset"] as? Double, (0...600).contains(offset),
              let a = row["start"] as? Double, (0...10000).contains(a),
              let b = row["end"] as? Double, b > a, b <= 10000,
              let envelope = row["auto"] as? [[Double]], (2...1024).contains(envelope.count)
        else { throw MixFailure.invalidPlan }
        start = Int((a * Self.sampleRate).rounded())
        end = Int((b * Self.sampleRate).rounded())
        self.channel = channel
        rate = speed
        sourceStart = offset * Self.sampleRate
        var shape = [Point]()
        for line in envelope {
            guard line.count == 3, (a-0.0001...b+0.0001).contains(line[0]),
                  (0...1).contains(line[1]), (0...1).contains(line[2]) else { throw MixFailure.invalidPlan }
            let f = Int((line[0] * Self.sampleRate).rounded())
            guard f >= (shape.last?.frame ?? start-1) else { throw MixFailure.invalidPlan }
            shape.append(Point(frame: f, gain: Float(line[1]), cut: Float(line[2])))
        }
        guard shape.first?.frame == start, shape.last?.frame == end else { throw MixFailure.invalidPlan }
        self.envelope = shape

        let file = directory.appendingPathComponent(key + ".wav")
        guard file.resolvingSymlinksInPath().standardizedFileURL == file.standardizedFileURL,
              let bytes = try? NSData(contentsOf: file, options: .alwaysMapped),
              bytes.length >= 44, bytes.length < 110_000_000 else { throw MixFailure.missingAudio }
        // RIFF can contain optional INFO chunks. Walk their lengths instead
        // of assuming every encoder writes a 44-byte WAVE header.
        func uint(_ i: Int, _ n: Int) -> Int {
            var result = 0
            let p = bytes.bytes.assumingMemoryBound(to: UInt8.self)
            for j in 0..<n { result |= Int(p[i+j]) << (8*j) }
            return result
        }
        guard uint(0,4) == 0x46464952, uint(8,4) == 0x45564157 else { throw MixFailure.missingAudio }
        var at = 12, samples = 0, valid = false
        while at <= bytes.length-8 {
            let tag = uint(at,4), size = uint(at+4,4)
            at += 8
            guard size <= bytes.length-at else { throw MixFailure.missingAudio }
            if tag == 0x20746d66 && size >= 16 {
                valid = uint(at,2)==1 && uint(at+2,2)==2 && uint(at+4,4)==44100 && uint(at+14,2)==16
            }
            if tag == 0x61746164 && valid { samples = size/4; break }
            at += size + size%2
        }
        guard samples > 1, sourceStart + Double(end-start)*rate <= Double(samples+2) else {
            throw MixFailure.missingAudio
        }
        audio = bytes
        frames = samples
        pcm = bytes.bytes.advanced(by: at).assumingMemoryBound(to: Int16.self)
    }

    // Only the audio thread touches segment, filter or smoothing state.
    // Manual gain, cut and tempo replace the plan while set and ease back to
    // the envelope on release, so takeover and resume never click.
    func add(_ l: UnsafeMutablePointer<Float>, _ r: UnsafeMutablePointer<Float>, at: Int, count: Int, control: DeckControl) {
        let first = max(at,start), last = min(at+count,end)
        if first >= last { return }
        // Keep the running source position across render callbacks so a manual
        // tempo change accumulates smoothly instead of snapping to the base rate
        // at every chunk boundary. A fresh voice or a seek starts at the plan.
        var pos = sourcePosition ?? (sourceStart + Double(first-start)*rate)
        var bandL = lowL, bandR = lowR, upperL = topL, upperR = topR
        var j = segment
        var g = gainState, c = cutState, m = midState, h = highState, rr = rateState
        let alpha: Float = 0.00055
        for f in first..<last {
            while j+2 < envelope.count && f >= envelope[j+1].frame { j += 1 }
            let p = envelope[j], q = envelope[j+1]
            let u = Float(f-p.frame)/Float(max(1,q.frame-p.frame))
            let envGain = p.gain + (q.gain-p.gain)*u
            let envCut = p.cut + (q.cut-p.cut)*u
            let wantGain = control.gain ?? envGain
            let wantCut = control.cut ?? envCut
            let wantMid = control.mid ?? 0
            let wantHigh = control.high ?? 0
            let wantRate = rate * Double(control.tempo ?? 1)
            if g == nil { g = wantGain; c = wantCut; m = wantMid; h = wantHigh; rr = wantRate }
            let nextGain = g! + (wantGain - g!)*alpha
            let nextCut = c! + (wantCut - c!)*alpha
            let nextMid = m! + (wantMid - m!)*alpha
            let nextHigh = h! + (wantHigh - h!)*alpha
            let nextRate = rr! + (wantRate - rr!)*Double(alpha)
            g = nextGain; c = nextCut; m = nextMid; h = nextHigh; rr = nextRate
            let gain = nextGain * (0.68/32768)
            let cut = nextCut * 0.937, midCut = nextMid * 0.937, highCut = nextHigh * 0.937
            let i = Int(pos)
            if i+1 >= frames { break }
            let x = Float(pos-Double(i)), k = i*2
            let a = Float(pcm[k]), b = Float(pcm[k+1])
            let left = a+(Float(pcm[k+2])-a)*x, right = b+(Float(pcm[k+3])-b)*x
            // Three complementary bands: low LP180, mid LP2500-LP180, high x-LP2500.
            // Each cut attenuates its band by up to 24 dB (0.937 linear).
            bandL += Self.kLow*(left-bandL)
            bandR += Self.kLow*(right-bandR)
            upperL += Self.kTop*(left-upperL)
            upperR += Self.kTop*(right-upperR)
            let midL = upperL-bandL, midR = upperR-bandR, highL = left-upperL, highR = right-upperR
            l[f-at] += (left - bandL*cut - midL*midCut - highL*highCut)*gain
            r[f-at] += (right - bandR*cut - midR*midCut - highR*highCut)*gain
            pos += nextRate
        }
        segment = j
        lowL = bandL
        lowR = bandR
        topL = upperL
        topR = upperR
        gainState = g
        cutState = c
        midState = m
        highState = h
        rateState = rr
        sourcePosition = pos
    }
}

final class MixStream {
    let voices: [MixVoice]
    let end: Int
    private var cursor: Int
    private let publication = NSLock()
    private var visibleFrame: Int
    private let controlLock = NSLock()
    private var targets = [DeckControl(), DeckControl()]
    private var snapshot = [DeckControl(), DeckControl()]
    init(_ rows: [[String:Any]], at: Double, directory: URL) throws {
        guard (1...12).contains(rows.count), (0...10000).contains(at) else { throw MixFailure.invalidPlan }
        voices = try rows.map { try MixVoice($0, directory:directory) }
        cursor = Int((at*MixVoice.sampleRate).rounded())
        visibleFrame = cursor
        end = voices.last!.end
        guard end > cursor else { throw MixFailure.invalidPlan }
        for i in voices.indices {
            let v = voices[i]
            guard v.start >= cursor, v.end <= end,
                  i==0 || v.start >= voices[i-1].start,
                  i<2 || v.start >= voices[i-2].end else { throw MixFailure.invalidPlan }
        }
    }
    var position: Double {
        publication.lock(); defer { publication.unlock() }
        return Double(min(visibleFrame,end))/MixVoice.sampleRate
    }
    // Called from the main thread; the audio thread takes a snapshot with
    // try-lock and otherwise keeps the last one.
    func setControl(channel: Int, control: String, value: Float?) {
        guard (0...1).contains(channel) else { return }
        controlLock.lock(); defer { controlLock.unlock() }
        switch control {
        case "gain": targets[channel].gain = value.map { min(1, max(0, $0)) }
        case "cut": targets[channel].cut = value.map { min(1, max(0, $0)) }
        case "mid": targets[channel].mid = value.map { min(1, max(0, $0)) }
        case "high": targets[channel].high = value.map { min(1, max(0, $0)) }
        case "tempo": targets[channel].tempo = value.map { min(1.08, max(0.92, $0)) }
        default: break
        }
    }
    func render(_ l: UnsafeMutablePointer<Float>, _ r: UnsafeMutablePointer<Float>, _ n: Int) {
        l.update(repeating:0, count:n); r.update(repeating:0, count:n)
        if controlLock.try() { snapshot = targets; controlLock.unlock() }
        for voice in voices { voice.add(l,r,at:cursor,count:n,control:snapshot[voice.channel]) }
        cursor += n
        // The real-time thread never waits for a UI read.
        if publication.try() { visibleFrame = cursor; publication.unlock() }
    }
}

final class DeckAudio {
    private var engine: AVAudioEngine?
    private var stream: MixStream?
    private var timer: Timer?
    var report: ((Int, Double, Bool) -> Void)?
    var active: Bool { stream != nil }
    var level: Float = 0.5 {
        didSet { engine?.mainMixerNode.outputVolume = min(1,max(0,level)) }
    }
    // WKScriptMessage bridges fractional JavaScript numbers to Double.
    static func volume(_ request: [String:Any], fallback: Float) -> Float {
        guard let value = request["volume"] as? Double, value.isFinite else { return fallback }
        return Float(min(1,max(0,value)))
    }
    func start(_ request:[String:Any], directory:URL) throws {
        stop()
        guard let rows = request["voices"] as? [[String:Any]], let seconds = request["at"] as? Double,
              let generation = request["generation"] as? Int else { throw MixFailure.invalidPlan }
        let mix = try MixStream(rows,at:seconds,directory:directory)
        let output = AVAudioEngine()
        let format = AVAudioFormat(standardFormatWithSampleRate:MixVoice.sampleRate,channels:2)!
        let node = AVAudioSourceNode(format:format) { _,_,frames,buffers in
            let chans = UnsafeMutableAudioBufferListPointer(buffers)
            guard chans.count == 2, let l = chans[0].mData, let r = chans[1].mData else { return -50 }
            mix.render(l.assumingMemoryBound(to:Float.self),r.assumingMemoryBound(to:Float.self),Int(frames))
            return noErr
        }
        output.attach(node)
        output.connect(node,to:output.mainMixerNode,format:format)
        level = Self.volume(request,fallback:level)
        output.mainMixerNode.outputVolume = level
        output.prepare()
        try output.start()
        engine = output
        stream = mix
        let ticker = Timer(timeInterval:0.075,repeats:true) { [weak self] _ in
            guard let self = self, let current = self.stream else { return }
            let t = current.position, done = t >= Double(current.end)/MixVoice.sampleRate
            self.report?(generation,t,done)
            if done { self.stop() }
        }
        timer = ticker
        RunLoop.main.add(ticker,forMode:.common)
        report?(generation,mix.position,false)
    }
    func control(_ body: [String: Any]) {
        guard let stream = stream, let channel = body["channel"] as? Int, (0...1).contains(channel),
              let control = body["control"] as? String, ["gain", "cut", "mid", "high", "tempo"].contains(control) else { return }
        let raw = body["value"]
        let value: Float?
        if raw == nil || raw is NSNull { value = nil }
        else if let number = raw as? Double, number.isFinite { value = Float(number) }
        else { return }
        stream.setControl(channel: channel, control: control, value: value)
    }
    func stop() {
        timer?.invalidate(); timer=nil
        engine?.stop(); engine=nil; stream=nil
    }
}
