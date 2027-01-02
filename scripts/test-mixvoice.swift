// Offline, synthetic sample-level regression for the native mix engine
// (MixVoice / MixStream). No app, audio device or shared Play Room data.
// Run: swiftc -O LocalAudio.swift scripts/test-mixvoice.swift -o /tmp/test-mixvoice -framework AVFoundation && /tmp/test-mixvoice
import Foundation

@main
struct MixVoiceTests {
    static let rate = 44_100
    static let key = "0123456789abcdef0123456789abcdef"
    static let frames = 4 * rate

    static func makeWAV(at url: URL) throws {
        var data = Data()
        func u32(_ v: UInt32) { var x = v.littleEndian; withUnsafeBytes(of: &x) { data.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { var x = v.littleEndian; withUnsafeBytes(of: &x) { data.append(contentsOf: $0) } }
        let bytes = frames * 4
        data.append("RIFF".data(using: .ascii)!); u32(UInt32(36 + bytes)); data.append("WAVE".data(using: .ascii)!)
        data.append("fmt ".data(using: .ascii)!); u32(16); u16(1); u16(2); u32(UInt32(rate)); u32(UInt32(rate * 4)); u16(4); u16(16)
        data.append("data".data(using: .ascii)!); u32(UInt32(bytes))
        var samples = [Int16](repeating: 0, count: frames * 2)
        for n in 0..<frames {
            let t = Double(n) / Double(rate)
            samples[n * 2] = Int16(max(-32000, min(32000, 18000 * sin(2 * .pi * 220 * t) + 6000 * sin(2 * .pi * 1100 * t))))
            samples[n * 2 + 1] = Int16(max(-32000, min(32000, 16000 * sin(2 * .pi * 330 * t))))
        }
        samples.withUnsafeBufferPointer { data.append(UnsafeBufferPointer(start: UnsafeRawPointer($0.baseAddress!).assumingMemoryBound(to: UInt8.self), count: samples.count * 2)) }
        try data.write(to: url)
    }

    static func row(channel: Int = 0, speed: Double = 1.0) -> [String: Any] {
        ["key": key, "channel": channel, "rate": speed, "offset": 0.0, "start": 0.0, "end": 2.0,
         "auto": [[0.0, 1.0, 0.0], [2.0, 1.0, 0.0]]]
    }

    static func render(_ rows: [[String: Any]], at: Double = 0, directory: URL,
                       controls: [(Int, String, Float?)] = [], chunks: [Int], total: Int,
                       changeAt: Int? = nil, release: (Int, String, Float?)? = nil) throws -> ([Float], [Float]) {
        let stream = try MixStream(rows, at: at, directory: directory)
        for (ch, name, value) in controls { stream.setControl(channel: ch, control: name, value: value) }
        var left = [Float](), right = [Float]()
        left.reserveCapacity(total); right.reserveCapacity(total)
        var done = 0, i = 0
        while done < total {
            if let change = changeAt, let rel = release, done >= change, done - chunksFor(change, chunks: chunks) < 0 {
                stream.setControl(channel: rel.0, control: rel.1, value: rel.2)
            }
            let n = min(chunks[i % chunks.count], total - done)
            var l = [Float](repeating: 0, count: n), r = [Float](repeating: 0, count: n)
            l.withUnsafeMutableBufferPointer { lp in r.withUnsafeMutableBufferPointer { rp in
                stream.render(lp.baseAddress!, rp.baseAddress!, n)
            } }
            left.append(contentsOf: l); right.append(contentsOf: r)
            done += n; i += 1
        }
        return (left, right)
    }

    static func chunksFor(_ n: Int, chunks: [Int]) -> Int { n }

    static func maxDiff(_ a: [Float], _ b: [Float]) -> Float {
        var m: Float = 0
        for i in 0..<min(a.count, b.count) { m = max(m, abs(a[i] - b[i])) }
        return m
    }
    static func rms(_ a: [Float], from: Int = 0) -> Double {
        var s = 0.0
        for i in from..<a.count { s += Double(a[i] * a[i]) }
        return (s / Double(a.count - from)).squareRoot()
    }
    static func check(_ ok: Bool, _ what: String) {
        if !ok { fputs("FAIL: \(what)\n", stderr); exit(1) }
        print("ok  \(what)")
    }

    static func main() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("mixvoice-test-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        try makeWAV(at: dir.appendingPathComponent(key + ".wav"))

        // ---- no-control baseline: chunk size must not change a single sample
        let baseChunks = [1, 7, 64, 257, 1024, 4096]
        for total in [1000, 30000] {
            let one = try render([row()], directory: dir, chunks: [total], total: total)
            for n in baseChunks where n <= total {
                let many = try render([row()], directory: dir, chunks: [n], total: total)
                let d = max(maxDiff(one.0, many.0), maxDiff(one.1, many.1))
                check(d < 1e-6, "no-control baseline chunk \(n) matches single call (\(d))")
            }
        }

        // ---- tempo override: chunk boundaries must not snap the source position
        for speed in [0.9, 1.0, 1.1] {
            for trim in [Float(0.92), 1.05, 1.08] {
                let total = 30000
                let one = try render([row(speed: speed)], directory: dir, controls: [(0, "tempo", trim)], chunks: [total], total: total)
                var worst: Float = 0
                for n in [7, 64, 257, 1024, 4096] {
                    let many = try render([row(speed: speed)], directory: dir, controls: [(0, "tempo", trim)], chunks: [n], total: total)
                    worst = max(worst, maxDiff(one.0, many.0))
                }
                check(worst < 1e-6, "tempo rate \(speed) trim \(trim) chunk-invariant (\(worst))")
            }
        }
        // tempo actually changes the signal compared with the plan
        do {
            let flat = try render([row()], directory: dir, chunks: [1024], total: 20000)
            let fast = try render([row()], directory: dir, controls: [(0, "tempo", 1.08)], chunks: [1024], total: 20000)
            check(maxDiff(flat.0, fast.0) > 0.1, "tempo override changes the audio")
        }

        // ---- all manual controls together are chunk-invariant
        do {
            let controls: [(Int, String, Float?)] = [(0, "gain", 0.4), (0, "cut", 0.5), (0, "mid", 0.6), (0, "high", 0.7), (0, "tempo", 1.03)]
            let total = 30000
            let one = try render([row()], directory: dir, controls: controls, chunks: [total], total: total)
            for n in [13, 256, 1024] {
                let many = try render([row()], directory: dir, controls: controls, chunks: [n], total: total)
                check(maxDiff(one.0, many.0) < 1e-6 && maxDiff(one.1, many.1) < 1e-6, "all controls chunk \(n) matches")
            }
        }

        // ---- channel isolation: tempo on A does not move B
        do {
            let rows = [row(channel: 0), row(channel: 1)]
            let total = 24000
            let both = try render(rows, directory: dir, controls: [(0, "tempo", 1.05)], chunks: [257], total: total)
            let a = try render([row(channel: 0)], directory: dir, controls: [(0, "tempo", 1.05)], chunks: [257], total: total)
            let b = try render([row(channel: 1)], directory: dir, chunks: [257], total: total)
            var d: Float = 0
            for i in 0..<total { d = max(d, abs(both.0[i] - (a.0[i] + b.0[i])), abs(both.1[i] - (a.1[i] + b.1[i]))) }
            check(d < 1e-5, "channel A tempo does not leak into B (\(d))")
            let untrimmed = try render(rows, directory: dir, chunks: [257], total: total)
            check(maxDiff(both.0, untrimmed.0) > 0.05, "channel A tempo changes the mix")
        }

        // ---- release back to automix: same output across chunkings, smooth boundary
        do {
            let total = 50000, cut = 22050
            func renderParts(_ stream: MixStream, _ parts: [(Int, [Int])]) throws -> [Float] {
                var out = [Float]()
                for (count, chunks) in parts {
                    var done = 0, i = 0
                    while done < count {
                        let n = min(chunks[i % chunks.count], count - done)
                        var l = [Float](repeating: 0, count: n), r = [Float](repeating: 0, count: n)
                        l.withUnsafeMutableBufferPointer { lp in r.withUnsafeMutableBufferPointer { rp in stream.render(lp.baseAddress!, rp.baseAddress!, n) } }
                        out.append(contentsOf: l); done += n; i += 1
                    }
                }
                return out
            }
            let streamA = try MixStream([row()], at: 0, directory: dir)
            streamA.setControl(channel: 0, control: "tempo", value: 1.08)
            var la = try renderParts(streamA, [(cut, [cut])])
            streamA.setControl(channel: 0, control: "tempo", value: nil)
            la.append(contentsOf: try renderParts(streamA, [(total - cut, [total - cut])]))
            let streamB = try MixStream([row()], at: 0, directory: dir)
            streamB.setControl(channel: 0, control: "tempo", value: 1.08)
            var lb = try renderParts(streamB, [(cut, [512, 1024, 64, 257])])
            streamB.setControl(channel: 0, control: "tempo", value: nil)
            lb.append(contentsOf: try renderParts(streamB, [(total - cut, [257, 64, 1024, 512])]))
            check(maxDiff(la, lb) < 1e-6, "release to automix chunk-invariant (\(maxDiff(la, lb)))")
            var jump: Float = 0
            for k in (cut - 4)..<(cut + 4) { jump = max(jump, abs(la[k] - la[k - 1])) }
            check(jump < 0.05, "release boundary has no step (\(jump))")
        }

        // ---- seek/restart: new stream starts from the plan position, not the old offset
        do {
            let at = 0.5, total = 8000
            let seekRow: [String: Any] = ["key": key, "channel": 0, "rate": 1.0, "offset": at, "start": at, "end": 2.0,
                                          "auto": [[at, 1.0, 0.0], [2.0, 1.0, 0.0]]]
            let one = try render([seekRow], at: at, directory: dir, controls: [(0, "tempo", 1.08)], chunks: [total], total: total)
            for n in [17, 257, 1024] {
                let many = try render([seekRow], at: at, directory: dir, controls: [(0, "tempo", 1.08)], chunks: [n], total: total)
                check(maxDiff(one.0, many.0) < 1e-6, "seek at \(at)s chunk \(n) matches")
            }
            let src = Double(Int(at * Double(rate)) - 0) * 1.0
            let n = Int(src)
            let t = Double(n) / Double(rate)
            let sample = Int16(max(-32000, min(32000, 18000 * sin(2 * .pi * 220 * t) + 6000 * sin(2 * .pi * 1100 * t))))
            let expected = Float(sample) * (0.68 / 32768)
            check(abs(one.0[0] - expected) < 0.002, "seek starts at the plan source position (\(one.0[0]) vs \(expected))")
        }

        // ---- mid/high genuinely filter the native signal
        do {
            let total = 20000
            let flat = try render([row()], directory: dir, chunks: [1024], total: total)
            let mid = try render([row()], directory: dir, controls: [(0, "mid", 1.0)], chunks: [1024], total: total)
            let low = try render([row()], directory: dir, controls: [(0, "cut", 1.0)], chunks: [1024], total: total)
            let high = try render([row()], directory: dir, controls: [(0, "high", 1.0)], chunks: [1024], total: total)
            let rf = rms(flat.0, from: 4000)
            let rm = rms(mid.0, from: 4000) / rf, rl = rms(low.0, from: 4000) / rf, rh = rms(high.0, from: 4000) / rf
            check(rm < 0.8, "mid cut lowers the 220/440 Hz content (\(rm))")
            check(rl < 0.85, "low cut lowers the 220 Hz content (\(rl))")
            check(rh > 0.93, "high cut leaves 220/440 Hz nearly alone (\(rh))")
        }

        print("mix voice: chunk-size invariance, tempo accumulation, isolation, release, seek and EQ passed")
    }
}
