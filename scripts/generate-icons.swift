#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation

let sizes = [48, 96, 128, 256, 512]
let fileManager = FileManager.default
let outputDir = URL(fileURLWithPath: fileManager.currentDirectoryPath)
    .appendingPathComponent("extension")
    .appendingPathComponent("icons")

try fileManager.createDirectory(at: outputDir, withIntermediateDirectories: true)

func renderIcon(size: Int) -> Data? {
    let width = size
    let height = size
    let scale = CGFloat(size) / 512.0

    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: width,
        pixelsHigh: height,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else {
        return nil
    }

    rep.size = NSSize(width: width, height: height)

    NSGraphicsContext.saveGraphicsState()
    guard let context = NSGraphicsContext(bitmapImageRep: rep) else {
        NSGraphicsContext.restoreGraphicsState()
        return nil
    }
    NSGraphicsContext.current = context

    let cg = context.cgContext
    cg.setAllowsAntialiasing(true)
    cg.setShouldAntialias(true)

    let rect = CGRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height))
    let inset = 20.0 * scale
    let tileRect = rect.insetBy(dx: inset, dy: inset)
    let cornerRadius = 104.0 * scale
    let tilePath = CGPath(roundedRect: tileRect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

    // Background gradient: deep slate to rich indigo
    cg.saveGState()
    cg.addPath(tilePath)
    cg.clip()

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bgColors = [
        NSColor(calibratedRed: 0.11, green: 0.14, blue: 0.24, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.06, green: 0.09, blue: 0.16, alpha: 1.0).cgColor,
    ] as CFArray
    if let gradient = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 1.0]) {
        cg.drawLinearGradient(
            gradient,
            start: CGPoint(x: 0, y: CGFloat(height)),
            end: CGPoint(x: CGFloat(width), y: 0),
            options: []
        )
    }
    cg.restoreGState()

    // Subtle tile border
    cg.saveGState()
    cg.addPath(tilePath)
    cg.setStrokeColor(NSColor(calibratedRed: 0.35, green: 0.45, blue: 0.68, alpha: 0.45).cgColor)
    cg.setLineWidth(max(1.5, 6.0 * scale))
    cg.strokePath()
    cg.restoreGState()

    // Syntax-colored braces: warm gold '{' and cyan '}'
    let braceFont = NSFont.monospacedSystemFont(ofSize: 270.0 * scale, weight: .bold)

    let leftAttr: [NSAttributedString.Key: Any] = [
        .font: braceFont,
        .foregroundColor: NSColor(calibratedRed: 0.984, green: 0.749, blue: 0.141, alpha: 1.0), // #fbbf24
    ]
    let rightAttr: [NSAttributedString.Key: Any] = [
        .font: braceFont,
        .foregroundColor: NSColor(calibratedRed: 0.133, green: 0.827, blue: 0.933, alpha: 1.0), // #22d3ee
    ]

    let leftStr = NSAttributedString(string: "{", attributes: leftAttr)
    let rightStr = NSAttributedString(string: "}", attributes: rightAttr)
    let leftSize = leftStr.size()
    let rightSize = rightStr.size()

    let centerY = (CGFloat(height) - leftSize.height) / 2.0 + 10.0 * scale
    leftStr.draw(at: NSPoint(x: 68.0 * scale, y: centerY))
    rightStr.draw(at: NSPoint(x: CGFloat(width) - rightSize.width - 68.0 * scale, y: centerY))

    // Three syntax-colored accent bars in the center (key, string, number)
    let barColors: [NSColor] = [
        NSColor(calibratedRed: 0.769, green: 0.710, blue: 0.992, alpha: 1.0), // #c4b5fd (key)
        NSColor(calibratedRed: 0.290, green: 0.871, blue: 0.502, alpha: 1.0), // #4ade80 (string)
        NSColor(calibratedRed: 0.376, green: 0.647, blue: 0.980, alpha: 1.0), // #60a5fa (number)
    ]
    let barWidths: [CGFloat] = [96.0, 120.0, 80.0]
    let barHeight = 24.0 * scale
    let barGap = 24.0 * scale
    let totalBarsHeight = CGFloat(barColors.count) * barHeight + CGFloat(barColors.count - 1) * barGap
    let startY = (CGFloat(height) - totalBarsHeight) / 2.0

    for (idx, color) in barColors.enumerated() {
        let w = barWidths[idx] * scale
        let x = (CGFloat(width) - w) / 2.0
        let y = startY + CGFloat(barColors.count - 1 - idx) * (barHeight + barGap)
        let barRect = CGRect(x: x, y: y, width: w, height: barHeight)
        let barPath = CGPath(roundedRect: barRect, cornerWidth: barHeight / 2.0, cornerHeight: barHeight / 2.0, transform: nil)
        cg.setFillColor(color.cgColor)
        cg.addPath(barPath)
        cg.fillPath()
    }

    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])
}

for size in sizes {
    guard let pngData = renderIcon(size: size) else {
        fputs("Failed to render icon size \(size)\n", stderr)
        exit(1)
    }
    let outURL = outputDir.appendingPathComponent("icon-\(size).png")
    try pngData.write(to: outURL)
    print("Generated \(outURL.path) (\(pngData.count) bytes)")
}
