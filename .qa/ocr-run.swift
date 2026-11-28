import Foundation
import Vision
import AppKit

// 用法: ./ocr-run <pagesDir> <out.jsonl>
// 逐页 OCR，输出每行一个 JSON: {"page":n,"lines":[{"t":text,"x":x,"y":y,"h":h}]}
// y 为 Vision 归一化坐标（左下为 0），供上层按间距分段。

let args = CommandLine.arguments
guard args.count >= 3 else { print("usage: ocr-run <pagesDir> <out.jsonl>"); exit(2) }
let dir = args[1]
let outPath = args[2]

struct Line: Encodable { let t: String; let x: Double; let y: Double; let h: Double }
struct Rec: Encodable { let page: Int; let lines: [Line] }

var records: [Rec] = []
let fm = FileManager.default
let files = (try? fm.contentsOfDirectory(atPath: dir))?.filter { $0.hasSuffix(".jpg") }.sorted() ?? []
var outLines: [String] = []
let enc = JSONEncoder()
enc.outputFormatting = []

let start = Date()
for (idx, name) in files.enumerated() {
    let path = (dir as NSString).appendingPathComponent(name)
    guard let img = NSImage(contentsOfFile: path),
          let tiff = img.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff),
          let cg = rep.cgImage else { continue }
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.usesLanguageCorrection = true
    req.recognitionLanguages = ["zh-Hans", "en-US"]
    let handler = VNImageRequestHandler(cgImage: cg, options: [:])
    var lines: [Line] = []
    do { try handler.perform([req]) } catch { continue }
    if let obs = req.results {
        for o in obs {
            guard let c = o.topCandidates(1).first else { continue }
            let bb = o.boundingBox
            lines.append(Line(t: c.string, x: Double(bb.minX), y: Double(bb.minY), h: Double(bb.height)))
        }
    }
    // Vision 返回顺序即阅读顺序；这里只做 y 保险排序（同块内）
    let rec = Rec(page: 0, lines: lines)
    // 页码从文件名 pNNN 取
    var pageNum = idx + 1
    if name.count >= 5, let n = Int(name.dropFirst().prefix(3)) { pageNum = n }
    let withPage = Rec(page: pageNum, lines: lines)
    if let data = try? enc.encode(withPage), let s = String(data: data, encoding: .utf8) {
        outLines.append(s)
    }
    _ = rec
    if idx % 20 == 0 {
        FileHandle.standardError.write("[ocr] \(idx+1)/\(files.count) \(name) elapsed \(Int(Date().timeIntervalSince(start)))s\n".data(using: .utf8)!)
    }
}
try? outLines.joined(separator: "\n").write(toFile: outPath, atomically: true, encoding: .utf8)
print("done \(files.count) pages -> \(outPath) in \(Int(Date().timeIntervalSince(start)))s")
