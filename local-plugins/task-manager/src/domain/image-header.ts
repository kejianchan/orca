// 只看文件头判断图片能否在面板里显示，口径同 Orca 宿主：静态 png / jpg / webp，每边不超过 4096。
export const IMAGE_MAX_SIDE = 4096

export type ImageInfo = { extension: 'png' | 'jpg' | 'webp' } | { error: string }

const UNSUPPORTED = { error: '不是静态的 png / jpg / webp 图片' }

export function inspectImage(bytes: Uint8Array): ImageInfo {
  const at = (index: number): number => bytes[index] ?? 0
  const ascii = (offset: number): string =>
    String.fromCharCode(...bytes.subarray(offset, offset + 4))
  const be = (offset: number, length: number): number =>
    Array.from({ length }, (_, i) => at(offset + i)).reduce((sum, byte) => sum * 256 + byte, 0)
  const le = (offset: number, length: number): number =>
    Array.from({ length }, (_, i) => at(offset + i)).reduceRight((sum, byte) => sum * 256 + byte, 0)
  const sized = (extension: 'png' | 'jpg' | 'webp', width: number, height: number): ImageInfo => {
    if (width < 1 || height < 1) {
      return UNSUPPORTED
    }
    return width > IMAGE_MAX_SIDE || height > IMAGE_MAX_SIDE
      ? { error: `图片超过 ${IMAGE_MAX_SIDE}×${IMAGE_MAX_SIDE} 像素（${width}×${height}）` }
      : { extension }
  }

  if (ascii(1).startsWith('PNG') && at(0) === 0x89 && ascii(12) === 'IHDR') {
    // acTL 出现在图像数据之前即动图。
    for (let offset = 8; offset + 8 <= bytes.length; offset += 12 + be(offset, 4)) {
      const type = ascii(offset + 4)
      if (type === 'acTL') {
        return UNSUPPORTED
      }
      if (type === 'IDAT' || type === 'IEND') {
        break
      }
    }
    return sized('png', be(16, 4), be(20, 4))
  }
  if (at(0) === 0xff && at(1) === 0xd8) {
    for (let offset = 2; offset + 9 < bytes.length;) {
      if (at(offset) !== 0xff) {
        return UNSUPPORTED
      }
      const marker = at(offset + 1)
      if (marker === 0xff) {
        offset += 1
        continue
      }
      // SOF0–SOF15（除 C4 / C8 / CC）带尺寸。
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return sized('jpg', be(offset + 7, 2), be(offset + 5, 2))
      }
      offset += 2 + be(offset + 2, 2)
    }
    return UNSUPPORTED
  }
  if (ascii(0) === 'RIFF' && ascii(8) === 'WEBP') {
    const chunk = ascii(12)
    if (chunk === 'VP8X') {
      return at(20) & 0x02 ? UNSUPPORTED : sized('webp', le(24, 3) + 1, le(27, 3) + 1)
    }
    if (chunk === 'VP8 ') {
      return sized('webp', le(26, 2) & 0x3fff, le(28, 2) & 0x3fff)
    }
    if (chunk === 'VP8L') {
      const bits = le(21, 4)
      return sized('webp', (bits % 16384) + 1, (Math.floor(bits / 16384) % 16384) + 1)
    }
  }
  return UNSUPPORTED
}
