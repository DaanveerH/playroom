// Original vector icon: a transparent off-white deck, drawn flat.
// Build assets locally; no bundled artwork or image libraries.
// Everything inside the tile is opaque: "clear" is drawn optically with zero, one and two layers of clear shell,
// so macOS never places the icon inside a grey box.
import AppKit

let root = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("PlayRoom.iconset")
try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)

func rgb(_ hex: Int) -> CGColor {
    CGColor(
        srgbRed: CGFloat((hex >> 16) & 255) / 255,
        green: CGFloat((hex >> 8) & 255) / 255,
        blue: CGFloat(hex & 255) / 255,
        alpha: 1
    )
}

let shell = [0xF2EFE6, 0xF8F6F0, 0xFFFDF7]
let board = [0x14243A, 0x8FB6D6, 0xD3E4EF]
let amber = [0xF5A31A, 0xFBC766, 0xFDE6BC]
let cream = 0xFFFAEC
let ink = 0x0E1319
let tape = 0xFF4A0A
let screw = 0xCBC5B4

func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat = 0) -> CGPath {
    CGPath(
        roundedRect: CGRect(x: x, y: y, width: w, height: h),
        cornerWidth: min(r, w / 2, h / 2),
        cornerHeight: min(r, w / 2, h / 2),
        transform: nil
    )
}

func disc(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGPath {
    CGPath(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r), transform: nil)
}

func draw(_ g: CGContext, pixels: Int) {
    func fill(_ path: CGPath, _ hex: Int) {
        g.setFillColor(rgb(hex))
        g.addPath(path)
        g.fillPath()
    }
    func within(_ path: CGPath, _ work: () -> Void) {
        g.saveGState()
        g.addPath(path)
        g.clip()
        work()
        g.restoreGState()
    }

    let fine = pixels >= 256
    let x: CGFloat = 490
    let y: CGFloat = 474
    let r: CGFloat = 276

    func inside(_ layers: Int) {
        fill(box(0, 0, 1024, 1024), shell[layers])
        within(box(176, 176, 672, 672, 110)) {
            fill(box(298, 0, 726, 1024), board[layers])
            fill(box(0, 0, 298, 1024), amber[layers])
        }
    }

    within(box(100, 100, 824, 824, 185.4)) {
        inside(0)
        within(disc(x, y, r)) { inside(1) }
        within(disc(x, y, r * 0.74)) { inside(2) }
        if fine {
            for i in 0..<24 {
                let a = CGFloat(i) * .pi / 12
                let px = x + cos(a) * r * 0.87
                let py = y + sin(a) * r * 0.87
                fill(disc(px, py, 10), px < 298 ? amber[2] : board[2])
            }
        }
        fill(disc(x, y, 90), ink)
        g.saveGState()
        g.translateBy(x: x, y: y)
        g.rotate(by: .pi / 4)
        fill(box(-31, -r * 1.045, 62, r * 0.365, 6), tape)
        g.restoreGState()
        for top: CGFloat in [690, 782] {
            fill(disc(238, top, 38), cream)
        }
        fill(box(778, 536, 24, 264, 12), shell[0])
        fill(box(738, 640, 104, 72, 12), cream)
        if fine {
            fill(box(738, 672, 104, 8), ink)
            for (u, v) in [(181, 181), (843, 181), (181, 843), (843, 843)] {
                fill(disc(CGFloat(u), CGFloat(v), 12), screw)
            }
        }
    }
}

// Omit 16x16 and 32x32 1x entries so macOS never boxes the tile in grey at small Dock sizes.
for (size, scale) in [(32, 2), (128, 1), (128, 2), (256, 1), (256, 2), (512, 1), (512, 2)] {
    let pixels = size * scale
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixels,
        pixelsHigh: pixels,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.current = context
    context.cgContext.translateBy(x: 0, y: CGFloat(pixels))
    context.cgContext.scaleBy(x: CGFloat(pixels) / 1024, y: -CGFloat(pixels) / 1024)
    draw(context.cgContext, pixels: pixels)
    NSGraphicsContext.restoreGraphicsState()
    let suffix = scale == 2 ? "@2x" : ""
    try bitmap.representation(using: .png, properties: [:])!
        .write(to: root.appendingPathComponent("icon_\(size)x\(size)\(suffix).png"))
}
