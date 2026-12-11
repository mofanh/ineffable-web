import { strFromU8, unzipSync } from "fflate"

const maxPartBytes = 1024 * 1024
const maxTotalBytes = 4 * maxPartBytes
const sources = {
  docx: /^word\/document\.xml$/,
  xlsx: /^xl\/(?:sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/,
  pptx: /^ppt\/slides\/slide\d+\.xml$/,
}

self.onmessage = ({ data }: MessageEvent<{ format: keyof typeof sources; bytes: ArrayBuffer }>) => {
  try {
    let total = 0
    let parts = 0
    let truncated = false
    const extracted = unzipSync(new Uint8Array(data.bytes), { filter: file => {
      if (!sources[data.format].test(file.name)) return false
      if (++parts > 48 || file.originalSize > maxPartBytes || total + file.originalSize > maxTotalBytes) {
        truncated = true
        return false
      }
      total += file.originalSize
      return true
    } })
    self.postMessage({ parts: Object.fromEntries(Object.entries(extracted).map(([name, bytes]) => [name, strFromU8(bytes)])), truncated })
  } catch {
    self.postMessage(null)
  }
}
