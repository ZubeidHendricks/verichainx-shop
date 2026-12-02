import AppKit
let S: CGFloat = 1024
let cs = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(data: nil, width: Int(S), height: Int(S), bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
func c(_ h: UInt32, _ a: CGFloat = 1) -> CGColor { CGColor(srgbRed: CGFloat(h>>16&255)/255, green: CGFloat(h>>8&255)/255, blue: CGFloat(h&255)/255, alpha: a) }
// Flip to top-left origin.
ctx.translateBy(x: 0, y: S); ctx.scaleBy(x: 1, y: -1)
// Background: coral gradient.
let g = CGGradient(colorsSpace: cs, colors: [c(0xFF8A5C), c(0xFF6B4A), c(0xE04E2E)] as CFArray, locations: [0, 0.55, 1])!
ctx.drawLinearGradient(g, start: CGPoint(x: 0, y: 0), end: CGPoint(x: S, y: S), options: [])
// Bag body.
let body = CGRect(x: 232, y: 352, width: 560, height: 500)
let bagPath = CGPath(roundedRect: body, cornerWidth: 96, cornerHeight: 96, transform: nil)
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: 24), blur: 48, color: c(0x8A2A14, 0.35))
ctx.addPath(bagPath); ctx.setFillColor(c(0xFFFFFF)); ctx.fillPath()
ctx.restoreGState()
// Handle.
ctx.setStrokeColor(c(0xFFFFFF)); ctx.setLineWidth(56); ctx.setLineCap(.round)
ctx.addArc(center: CGPoint(x: 512, y: 360), radius: 150, startAngle: .pi, endAngle: 0, clockwise: false)
ctx.strokePath()
// Face: eyes and smile in ink.
ctx.setFillColor(c(0x201E26))
ctx.fillEllipse(in: CGRect(x: 384, y: 520, width: 64, height: 84))
ctx.fillEllipse(in: CGRect(x: 576, y: 520, width: 64, height: 84))
ctx.setStrokeColor(c(0x201E26)); ctx.setLineWidth(40)
ctx.addArc(center: CGPoint(x: 512, y: 620), radius: 120, startAngle: .pi * 0.2, endAngle: .pi * 0.8, clockwise: false)
ctx.strokePath()
// AI sparkle, top right.
func sparkle(_ cx: CGFloat, _ cy: CGFloat, _ r: CGFloat) {
  let p = CGMutablePath(); let k = r * 0.22
  p.move(to: CGPoint(x: cx, y: cy - r))
  p.addQuadCurve(to: CGPoint(x: cx + r, y: cy), control: CGPoint(x: cx + k, y: cy - k))
  p.addQuadCurve(to: CGPoint(x: cx, y: cy + r), control: CGPoint(x: cx + k, y: cy + k))
  p.addQuadCurve(to: CGPoint(x: cx - r, y: cy), control: CGPoint(x: cx - k, y: cy + k))
  p.addQuadCurve(to: CGPoint(x: cx, y: cy - r), control: CGPoint(x: cx - k, y: cy - k))
  ctx.addPath(p); ctx.setFillColor(c(0xFFFFFF)); ctx.fillPath()
}
sparkle(812, 236, 92); sparkle(886, 372, 44)
let img = ctx.makeImage()!
let rep = NSBitmapImageRep(cgImage: img)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
