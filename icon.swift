import Cocoa
import CoreGraphics
import ImageIO
import Metal
import UniformTypeIdentifiers

// Renders Play Room's floating 3D frosted polycarbonate DJ deck icon via Metal SDF raymarching
// into a transparent 1024x1024 PNG (AppIcon3D.png) and a macOS PlayRoom.iconset directory.

struct Params {
    var camPos: SIMD3<Float>
    var focal: Float
    var target: SIMD3<Float>
    var spp: Float
    var exposure: Float
    var seed: Float
    var flags: Float
    var pad0: Float = 0
    var pad1: Float = 0
}

@inline(__always) func srgb(_ x: Float) -> Float {
    let c = max(0.0, min(1.0, x))
    return c <= 0.0031308 ? c * 12.92 : 1.055 * powf(c, 1.0 / 2.4) - 0.055
}

@inline(__always) func aces(_ x: Float) -> Float {
    let c = max(0.0, x)
    return (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14)
}

func savePNG(_ image: CGImage, to url: URL) throws {
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        throw NSError(domain: "icon.swift", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create PNG destination"])
    }
    CGImageDestinationAddImage(dest, image, nil)
    if !CGImageDestinationFinalize(dest) {
        throw NSError(domain: "icon.swift", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to write PNG"])
    }
}

func resize(_ image: CGImage, to size: Int) -> CGImage {
    let cs = CGColorSpace(name: CGColorSpace.sRGB)!
    let ctx = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
        space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
    return ctx.makeImage()!
}

let args = CommandLine.arguments
let outRoot = URL(fileURLWithPath: args.count > 1 ? args[1] : ".")
let webIconPath: String? = {
    if let idx = args.firstIndex(of: "--web-icon"), idx + 1 < args.count {
        return args[idx + 1]
    }
    return nil
}()

let scriptDir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let shaderURL = scriptDir.appendingPathComponent("icon.metal")
let shaderSrc = try String(contentsOf: shaderURL, encoding: .utf8)

guard let device = MTLCreateSystemDefaultDevice() else {
    fatalError("Metal device unavailable")
}
let library = try device.makeLibrary(source: shaderSrc, options: nil)
guard let fn = library.makeFunction(name: "renderIcon") else {
    fatalError("Missing renderIcon kernel in icon.metal")
}
let pso = try device.makeComputePipelineState(function: fn)
let queue = device.makeCommandQueue()!

let size = 1024
let spp: Float = 96
let seed: Float = 7
let exposure: Float = 0.76
let az: Float = 34 * .pi / 180
let el: Float = 45 * .pi / 180
let dist: Float = 6.0
let focal: Float = 3.72
let target = SIMD3<Float>(0, 0, -0.14)
let dir = SIMD3<Float>(sin(az) * cos(el), -cos(az) * cos(el), sin(el))
let camPos = target + dir * dist

let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba32Float, width: size, height: size, mipmapped: false)
td.usage = [.shaderWrite, .shaderRead]
td.storageMode = .shared
let tex = device.makeTexture(descriptor: td)!

var params = Params(camPos: camPos, focal: focal, target: target, spp: spp, exposure: exposure, seed: seed, flags: 0)
let cb = queue.makeCommandBuffer()!
let enc = cb.makeComputeCommandEncoder()!
enc.setComputePipelineState(pso)
enc.setTexture(tex, index: 0)
enc.setBytes(&params, length: MemoryLayout<Params>.stride, index: 0)
let tg = 16
let groups = (size + tg - 1) / tg
enc.dispatchThreadgroups(MTLSize(width: groups, height: groups, depth: 1), threadsPerThreadgroup: MTLSize(width: tg, height: tg, depth: 1))
enc.endEncoding()
cb.commit()
cb.waitUntilCompleted()
if let err = cb.error { fatalError("Metal render failed: \(err)") }

var buf = [Float](repeating: 0, count: size * size * 4)
tex.getBytes(&buf, bytesPerRow: size * 16, from: MTLRegionMake2D(0, 0, size, size), mipmapLevel: 0)

var out = [UInt8](repeating: 0, count: size * size * 4)
for i in 0..<(size * size) {
    let pr = buf[i * 4 + 0], pg = buf[i * 4 + 1], pb = buf[i * 4 + 2], pa = buf[i * 4 + 3]
    let a = max(0.0, min(1.0, pa))
    let px = i % size, py = i / size
    var h = UInt32(truncatingIfNeeded: px &* 374761393 &+ py &* 668265263) &+ UInt32(seed)
    h = (h ^ (h >> 13)) &* 1274126177
    let dither = (Float(h & 0xffff) / 65535.0 - 0.5) / 255.0
    var r: Float = 0, g: Float = 0, b: Float = 0
    if a > 1e-5 {
        let inv = 1.0 / a
        r = srgb(aces(pr * inv * exposure)) + dither
        g = srgb(aces(pg * inv * exposure)) + dither
        b = srgb(aces(pb * inv * exposure)) + dither
    }
    out[i * 4 + 0] = UInt8(max(0, min(255, Int((r * 255.0).rounded()))))
    out[i * 4 + 1] = UInt8(max(0, min(255, Int((g * 255.0).rounded()))))
    out[i * 4 + 2] = UInt8(max(0, min(255, Int((b * 255.0).rounded()))))
    out[i * 4 + 3] = UInt8(max(0, min(255, Int((a * 255.0).rounded()))))
}

let cs = CGColorSpace(name: CGColorSpace.sRGB)!
let provider = CGDataProvider(data: Data(out) as CFData)!
let hero = CGImage(
    width: size, height: size, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: size * 4,
    space: cs, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
    provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent
)!

try FileManager.default.createDirectory(at: outRoot, withIntermediateDirectories: true)
try savePNG(hero, to: outRoot.appendingPathComponent("AppIcon3D.png"))

let iconset = outRoot.appendingPathComponent("PlayRoom.iconset")
try? FileManager.default.removeItem(at: iconset)
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)

// Omit 16x16 and 32x32 @1x slots so macOS scales crisp high-res artwork cleanly.
let slots: [(String, Int)] = [
    ("icon_16x16@2x.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]
for (name, px) in slots {
    let img = px == size ? hero : resize(hero, to: px)
    try savePNG(img, to: iconset.appendingPathComponent(name))
}

if let webOut = webIconPath {
    try savePNG(resize(hero, to: 256), to: URL(fileURLWithPath: webOut))
}
