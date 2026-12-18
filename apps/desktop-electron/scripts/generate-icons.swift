#!/usr/bin/env swift

import AppKit
import Foundation

let packageRoot = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let movoRoot = ProcessInfo.processInfo.environment["MOVO_SOURCE_DIR"]
  .map { URL(fileURLWithPath: $0, relativeTo: packageRoot).standardizedFileURL }
  ?? packageRoot.appendingPathComponent("../..").standardizedFileURL
let sourceURL = movoRoot.appendingPathComponent("apps/user-web/public/movo-logo.png")
let buildURL = packageRoot.appendingPathComponent("build")
let outputURL = buildURL.appendingPathComponent("icon.png")
let iconsetURL = buildURL.appendingPathComponent("icon.iconset")

// Keep the rendered tile slightly inside the 1024 px canvas so its visual
// weight matches the standard macOS Dock icon family. The logo scales with the
// tile instead of independently crowding the white background.
let designCanvasSize: CGFloat = 1024
let macTileInset: CGFloat = 88
let macTileCornerRadius: CGFloat = 194
let macMarkWidth: CGFloat = 644
// Windows taskbar icons are displayed much smaller than macOS Dock icons.
// Keep the Mac artwork untouched and give only ICO frames a fuller silhouette.
let windowsTileInset: CGFloat = 28
let windowsScale = (designCanvasSize - windowsTileInset * 2) / (designCanvasSize - macTileInset * 2)

guard let loadedSource = NSImage(contentsOf: sourceURL) else {
  fputs("Unable to load MOVO mark at \(sourceURL.path)\n", stderr)
  exit(1)
}
let source = loadedSource

func renderIcon(
  size: Int,
  tileInset: CGFloat = macTileInset,
  tileCornerRadius: CGFloat = macTileCornerRadius,
  markWidth: CGFloat = macMarkWidth
) -> Data {
  let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: size,
    pixelsHigh: size,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  )!
  bitmap.size = NSSize(width: size, height: size)

  NSGraphicsContext.saveGraphicsState()
  let graphics = NSGraphicsContext(bitmapImageRep: bitmap)!
  graphics.imageInterpolation = .high
  NSGraphicsContext.current = graphics

  let scale = CGFloat(size) / designCanvasSize
  let tileSize = designCanvasSize - (tileInset * 2)
  let background = NSRect(
    x: tileInset * scale,
    y: tileInset * scale,
    width: tileSize * scale,
    height: tileSize * scale
  )
  NSColor.white.setFill()
  NSBezierPath(
    roundedRect: background,
    xRadius: tileCornerRadius * scale,
    yRadius: tileCornerRadius * scale
  ).fill()

  let logoWidth = markWidth * scale
  let logoHeight = logoWidth * source.size.height / source.size.width
  let logoRect = NSRect(
    x: (CGFloat(size) - logoWidth) / 2,
    y: (CGFloat(size) - logoHeight) / 2,
    width: logoWidth,
    height: logoHeight
  )
  source.draw(in: logoRect, from: .zero, operation: .sourceOver, fraction: 1)
  graphics.flushGraphics()
  NSGraphicsContext.restoreGraphicsState()

  return bitmap.representation(using: .png, properties: [:])!
}

func appendLittleEndian<T: FixedWidthInteger>(_ value: T, to data: inout Data) {
  var littleEndian = value.littleEndian
  withUnsafeBytes(of: &littleEndian) { data.append(contentsOf: $0) }
}

func writeIco(images: [(size: Int, data: Data)], to url: URL) throws {
  var result = Data()
  appendLittleEndian(UInt16(0), to: &result)
  appendLittleEndian(UInt16(1), to: &result)
  appendLittleEndian(UInt16(images.count), to: &result)

  var offset = 6 + images.count * 16
  for image in images {
    result.append(UInt8(image.size == 256 ? 0 : image.size))
    result.append(UInt8(image.size == 256 ? 0 : image.size))
    result.append(0)
    result.append(0)
    appendLittleEndian(UInt16(1), to: &result)
    appendLittleEndian(UInt16(32), to: &result)
    appendLittleEndian(UInt32(image.data.count), to: &result)
    appendLittleEndian(UInt32(offset), to: &result)
    offset += image.data.count
  }
  for image in images { result.append(image.data) }
  try result.write(to: url, options: .atomic)
}

try FileManager.default.createDirectory(at: buildURL, withIntermediateDirectories: true)
try renderIcon(size: 1024).write(to: outputURL, options: .atomic)

try? FileManager.default.removeItem(at: iconsetURL)
try FileManager.default.createDirectory(at: iconsetURL, withIntermediateDirectories: true)
for (points, pixels, suffix) in [
  (16, 16, ""), (16, 32, "@2x"),
  (32, 32, ""), (32, 64, "@2x"),
  (128, 128, ""), (128, 256, "@2x"),
  (256, 256, ""), (256, 512, "@2x"),
  (512, 512, ""), (512, 1024, "@2x"),
] {
  let url = iconsetURL.appendingPathComponent("icon_\(points)x\(points)\(suffix).png")
  try renderIcon(size: pixels).write(to: url, options: .atomic)
}

let iconutil = Process()
iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
iconutil.arguments = ["--convert", "icns", "--output", buildURL.appendingPathComponent("icon.icns").path, iconsetURL.path]
try iconutil.run()
iconutil.waitUntilExit()
guard iconutil.terminationStatus == 0 else { exit(iconutil.terminationStatus) }
try FileManager.default.removeItem(at: iconsetURL)

let icoImages = [16, 24, 32, 48, 64, 128, 256].map {
  ($0, renderIcon(
    size: $0,
    tileInset: windowsTileInset,
    tileCornerRadius: macTileCornerRadius * windowsScale,
    markWidth: macMarkWidth * windowsScale
  ))
}
try writeIco(images: icoImages, to: buildURL.appendingPathComponent("icon.ico"))
print("Generated white-background MOVO desktop icons in \(buildURL.path)")
