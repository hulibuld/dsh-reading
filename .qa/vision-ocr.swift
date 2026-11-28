import Foundation
import Vision
import AppKit

// 用法: swift vision-ocr.swift <img1> [img2 ...]
// 输出: 每个文件一段, 以 ===FILE:<path>=== 开头
let args = Array(CommandLine.arguments.dropFirst())
for path in args {
    print("===FILE:\(path)@@")
    guard let img = NSImage(contentsOfFile: path),
          let tiff = img.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff),
          let cg = rep.cgImage else { print("@@LOADFAIL"); continue }
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.usesLanguageCorrection = true
    req.recognitionLanguages = ["zh-Hans", "en-US"]
    let handler = VNImageRequestHandler(cgImage: cg, options: [:])
    do { try handler.perform([req]) } catch { print("@@ERR \(error)"); continue }
    if let obs = req.results {
        for o in obs {
            if let c = o.topCandidates(1).first { print(c.string) }
        }
    }
    print("@@END")
}
