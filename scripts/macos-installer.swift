// Run on macOS with the output directory as the sole argument.
// Coordinates are in points, with the origin at the top left.
import AppKit

let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let iconset = output.appendingPathComponent("Multi-Converter.iconset")
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)
func color(_ hex: Int, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: alpha)
}

func render(_ url: URL, _ width: Int, _ height: Int, _ scale: Int, draw: () -> Void) throws {
    let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width * scale,
        pixelsHigh: height * scale, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
        isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let context = NSGraphicsContext(bitmapImageRep: image)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context.cgContext, flipped: true)
    context.cgContext.translateBy(x: 0, y: CGFloat(height * scale))
    context.cgContext.scaleBy(x: CGFloat(scale), y: -CGFloat(scale))
    draw()
    NSGraphicsContext.restoreGraphicsState()
    try image.representation(using: .png, properties: [:])!.write(to: url)
}

// Continuous corners, aligned with the macOS icon grid. Draw the mark at each
// size to keep the cross and the dot separate even in Finder list view.
func icon(_ points: Int, pixels: Int) {
    let unit = CGFloat(points) / 1024
    NSGraphicsContext.current!.cgContext.scaleBy(x: unit, y: unit)
    let outline = NSBezierPath()
    outline.move(to: NSPoint(x: 512, y: 100))
    for corner in 0..<4 {
        func point(_ x: CGFloat, _ y: CGFloat) -> NSPoint {
            switch corner {
            case 0: return NSPoint(x: x, y: y)
            case 1: return NSPoint(x: 1024-y, y: x)
            case 2: return NSPoint(x: 1024-x, y: 1024-y)
            default: return NSPoint(x: y, y: 1024-x)
            }
        }
        outline.line(to: point(644, 100))
        outline.curve(to: point(862, 162), controlPoint1: point(772, 100), controlPoint2: point(816, 116))
        outline.curve(to: point(924, 380), controlPoint1: point(908, 208), controlPoint2: point(924, 252))
        outline.line(to: point(924, 512))
    }
    outline.close()
    NSGraphicsContext.saveGraphicsState()
    let shadow = NSShadow()
    shadow.shadowColor = color(0x392012, 0.26)
    shadow.shadowOffset = NSSize(width: 0, height: -0.024 * CGFloat(points))
    shadow.shadowBlurRadius = 0.036 * CGFloat(points)
    shadow.set()
    color(0xffffff).setFill()
    outline.fill()
    NSGraphicsContext.restoreGraphicsState()
    NSGradient(colors: [color(0xffffff), color(0xfffbf2), color(0xf8ebd7)])!.draw(in: outline, angle: 80)
    color(0x362a1d, 0.26).setStroke()
    outline.lineWidth = 6
    outline.stroke()
    // Align the centre of the small strokes to a pixel centre. The 1x and
    // Retina slots with the same pixel dimensions should use the same mark.
    let center, bar, span, dotCenter, radius: CGFloat
    switch pixels {
    case 16: (center, bar, span, dotCenter, radius) = (480, 96, 416, 736, 96)
    case 32: (center, bar, span, dotCenter, radius) = (496, 92, 416, 736, 96)
    case 64: (center, bar, span, dotCenter, radius) = (488, 80, 424, 724, 99)
    default: (center, bar, span, dotCenter, radius) = (488, 74, 424, 724, 99)
    }
    let cross = NSBezierPath()
    cross.appendRoundedRect(NSRect(x: center-span/2, y: center-bar/2, width: span, height: bar), xRadius: bar/2, yRadius: bar/2)
    cross.appendRoundedRect(NSRect(x: center-bar/2, y: center-span/2, width: bar, height: span), xRadius: bar/2, yRadius: bar/2)
    NSGradient(starting: color(0x443d36), ending: color(0x241d19))!.draw(in: cross, angle: 90)
    let dot = NSBezierPath(ovalIn: NSRect(x: dotCenter-radius, y: dotCenter-radius, width: 2*radius, height: 2*radius))
    NSGradient(colors: [color(0xf59955), color(0xd76b2e), color(0xb54716)])!.draw(in: dot, angle: 65)
}
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 1 ? "" : "@2x"
        try render(iconset.appendingPathComponent("icon_\(size)x\(size)\(suffix).png"), size, size, scale) {
            icon(size, pixels: size * scale)
        }
    }
}

func label(_ parts: [(String, NSFont.Weight, Int)], size: CGFloat, y: CGFloat) {
    let line = NSMutableAttributedString()
    for (text, weight, tint) in parts {
        line.append(NSAttributedString(string: text, attributes: [
            .font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color(tint)
        ]))
    }
    line.draw(at: NSPoint(x: (780 - line.size().width) / 2, y: y))
}

for scale in [1, 2] {
    let name = scale == 1 ? "install.png" : "install@2x.png"
    try render(output.appendingPathComponent(name), 780, 400, scale) {
        color(0xfffbf3).setFill()
        NSRect(x: 0, y: 0, width: 780, height: 400).fill()
        // Fine contour lines frame the gesture without competing with Finder labels.
        for i in 0..<26 {
            let r = CGFloat(i) * 6
            for side in [false, true] {
                let x: CGFloat = side ? 828 : -48
                let y: CGFloat = side ? 420 : -20
                let curve = NSBezierPath(ovalIn: NSRect(x: x-92-r, y: y-76-r*0.68,
                    width: 184+r*2, height: 152+r*1.36))
                color(side ? 0x327761 : 0xcf682b, 0.35 - CGFloat(i)*0.013).setStroke()
                curve.lineWidth = 1
                curve.stroke()
            }
        }
        label([("Drag ", .regular, 0x504d45), ("Multi-Converter", .bold, 0x22241e),
               (" to ", .regular, 0x504d45), ("Applications", .bold, 0x22241e)], size: 23, y: 39)
        let arrow = NSBezierPath()
        arrow.move(to: NSPoint(x: 340, y: 193))
        arrow.line(to: NSPoint(x: 440, y: 193))
        arrow.move(to: NSPoint(x: 421, y: 174))
        arrow.line(to: NSPoint(x: 440, y: 193))
        arrow.line(to: NSPoint(x: 421, y: 212))
        arrow.lineWidth = 5
        arrow.lineCapStyle = .round
        arrow.lineJoinStyle = .round
        color(0xbd5320).setStroke()
        arrow.stroke()
        label([("Formats change. ", .medium, 0x57534c), ("Freedom stays.", .bold, 0x286451)], size: 15, y: 353)
    }
}
