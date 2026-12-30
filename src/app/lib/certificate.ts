import { buildCertificatePdf, certificateContent, CERTIFICATE_SIGNOFF, type CertificateContent } from '../../shared/certificate'
import type { HallAward } from '../../shared/hall-of-fame'

export const CERTIFICATE_WIDTH = 2339
export const CERTIFICATE_HEIGHT = 1654

const LOGO_SRC = '/brand/adventur-next-logo-light.svg'
const DISPLAY = "'Agdasima', 'Arial Narrow', Arial, sans-serif"
const BODY = "'Geist Variable', 'Inter Variable', Arial, sans-serif"
const GOLD = '#E9A23B'
const SAND = '#F1C66D'
const CREAM = '#F4EFE2'
const SOFT = '#C7D5D9'

let logoPromise: Promise<HTMLImageElement | null> | null = null

function loadLogoOnce(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = src
  })
}

/** Load the logo once. A failed load is not cached, so the next certificate can try again. */
function loadLogo(): Promise<HTMLImageElement | null> {
  if (logoPromise) return logoPromise
  logoPromise = (async () => {
    const image = (await loadLogoOnce(LOGO_SRC)) ?? (await loadLogoOnce(`${LOGO_SRC}?retry=1`))
    if (!image) logoPromise = null
    return image
  })()
  return logoPromise
}

async function waitForFonts() {
  try {
    await Promise.all([
      document.fonts.load(`700 96px ${DISPLAY}`),
      document.fonts.load(`400 34px ${BODY}`),
      document.fonts.load(`600 34px ${BODY}`),
    ])
    await document.fonts.ready
  } catch {
    // Canvas falls back to the system sans-serif if a font is unavailable.
  }
}

function setFont(ctx: CanvasRenderingContext2D, weight: number | string, size: number, family: string, italic = false) {
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${family}`
}

function drawSpacedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number) {
  const characters = [...text]
  const widths = characters.map((character) => ctx.measureText(character).width)
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * Math.max(0, characters.length - 1)
  const previousAlign = ctx.textAlign
  ctx.textAlign = 'left'
  let cursor = x - total / 2
  for (let index = 0; index < characters.length; index += 1) {
    ctx.fillText(characters[index], cursor, y)
    cursor += widths[index] + spacing
  }
  ctx.textAlign = previousAlign
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minSize: number,
  weight: number | string,
  family: string,
) {
  let size = startSize
  while (size > minSize) {
    setFont(ctx, weight, size, family)
    if (ctx.measureText(text).width <= maxWidth) break
    size -= 2
  }
  setFont(ctx, weight, size, family)
  return size
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line)
        line = word
      } else {
        line = next
      }
    }
    if (line) lines.push(line)
  }
  return lines.length ? lines : ['']
}

function fitWrapped(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
  startSize: number,
  minSize: number,
  weight: number | string,
  family: string,
) {
  let size = startSize
  while (size > minSize) {
    setFont(ctx, weight, size, family)
    if (wrapLines(ctx, text, maxWidth).length <= maxLines) break
    size -= 2
  }
  setFont(ctx, weight, size, family)
  const lines = wrapLines(ctx, text, maxWidth)
  if (lines.length <= maxLines) return { size, lines }
  const clipped = lines.slice(0, maxLines)
  let last = clipped[maxLines - 1]
  while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1)
  clipped[maxLines - 1] = `${last.trimEnd()}…`
  return { size, lines: clipped }
}

function drawDiamond(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(x, y - size)
  ctx.lineTo(x + size, y)
  ctx.lineTo(x, y + size)
  ctx.lineTo(x - size, y)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawDivider(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, color: string) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x - width / 2, y)
  ctx.lineTo(x - 20, y)
  ctx.moveTo(x + 20, y)
  ctx.lineTo(x + width / 2, y)
  ctx.stroke()
  drawDiamond(ctx, x, y, 8, color)
  ctx.restore()
}

function drawBackground(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const base = ctx.createLinearGradient(0, 0, width, height)
  base.addColorStop(0, '#0A3248')
  base.addColorStop(0.52, '#082B3D')
  base.addColorStop(1, '#061F2B')
  ctx.fillStyle = base
  ctx.fillRect(0, 0, width, height)

  const glow = ctx.createRadialGradient(width * 0.82, height * 0.16, 0, width * 0.82, height * 0.16, 620)
  glow.addColorStop(0, 'rgba(233, 162, 59, 0.16)')
  glow.addColorStop(0.55, 'rgba(233, 162, 59, 0.05)')
  glow.addColorStop(1, 'rgba(233, 162, 59, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  // Restrained mountain layers along the bottom.
  ctx.save()
  ctx.fillStyle = 'rgba(18, 87, 111, 0.62)'
  ctx.beginPath()
  ctx.moveTo(0, 1430)
  ctx.lineTo(230, 1280)
  ctx.lineTo(430, 1380)
  ctx.lineTo(720, 1198)
  ctx.lineTo(980, 1368)
  ctx.lineTo(1240, 1238)
  ctx.lineTo(1510, 1402)
  ctx.lineTo(1800, 1264)
  ctx.lineTo(2070, 1382)
  ctx.lineTo(width, 1292)
  ctx.lineTo(width, height)
  ctx.lineTo(0, height)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = 'rgba(8, 43, 61, 0.88)'
  ctx.beginPath()
  ctx.moveTo(0, 1512)
  ctx.lineTo(260, 1408)
  ctx.lineTo(520, 1486)
  ctx.lineTo(820, 1348)
  ctx.lineTo(1080, 1478)
  ctx.lineTo(1390, 1362)
  ctx.lineTo(1680, 1492)
  ctx.lineTo(1980, 1390)
  ctx.lineTo(width, 1470)
  ctx.lineTo(width, height)
  ctx.lineTo(0, height)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = 'rgba(5, 28, 40, 0.9)'
  ctx.beginPath()
  ctx.moveTo(0, 1584)
  ctx.lineTo(360, 1510)
  ctx.lineTo(720, 1562)
  ctx.lineTo(1120, 1468)
  ctx.lineTo(1480, 1566)
  ctx.lineTo(1880, 1496)
  ctx.lineTo(width, 1560)
  ctx.lineTo(width, height)
  ctx.lineTo(0, height)
  ctx.closePath()
  ctx.fill()

  // Soft snow caps on the highest peaks.
  ctx.fillStyle = 'rgba(233, 242, 242, 0.12)'
  for (const [px, py, span] of [[720, 1198, 38], [1240, 1238, 30], [1800, 1264, 30]] as const) {
    ctx.beginPath()
    ctx.moveTo(px, py)
    ctx.lineTo(px + span, py + span * 1.15)
    ctx.lineTo(px + span * 0.25, py + span * 0.9)
    ctx.lineTo(px - span * 0.2, py + span * 1.2)
    ctx.lineTo(px - span, py + span * 1.1)
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
}

function drawBorder(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.save()
  ctx.strokeStyle = 'rgba(233, 162, 59, 0.78)'
  ctx.lineWidth = 4
  ctx.strokeRect(44, 44, width - 88, height - 88)
  ctx.strokeStyle = 'rgba(233, 162, 59, 0.28)'
  ctx.lineWidth = 2
  ctx.strokeRect(64, 64, width - 128, height - 128)

  // Small corner marks keep the frame elegant without clutter.
  ctx.strokeStyle = 'rgba(233, 162, 59, 0.7)'
  ctx.lineWidth = 3
  const arm = 46
  for (const [x, y, sx, sy] of [[96, 96, 1, 1], [width - 96, 96, -1, 1], [96, height - 96, 1, -1], [width - 96, height - 96, -1, -1]] as const) {
    ctx.beginPath()
    ctx.moveTo(x, y + sy * arm)
    ctx.lineTo(x, y)
    ctx.lineTo(x + sx * arm, y)
    ctx.stroke()
  }
  ctx.restore()
}

async function renderCanvas(content: CertificateContent): Promise<HTMLCanvasElement> {
  await waitForFonts()
  const logo = await loadLogo()
  const canvas = document.createElement('canvas')
  canvas.width = CERTIFICATE_WIDTH
  canvas.height = CERTIFICATE_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('The certificate canvas is not available in this browser.')
  const width = canvas.width
  const height = canvas.height
  const center = width / 2
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'

  drawBackground(ctx, width, height)
  drawBorder(ctx, width, height)

  // The approved light ADVENTUR NEXT logo, drawn at its original aspect ratio.
  if (logo) {
    const logoHeight = 206
    const naturalWidth = logo.naturalWidth || 640
    const naturalHeight = logo.naturalHeight || 660
    const logoWidth = logoHeight * (naturalWidth / naturalHeight)
    ctx.drawImage(logo, center - logoWidth / 2, 78, logoWidth, logoHeight)
  } else {
    ctx.fillStyle = SAND
    setFont(ctx, 700, 40, BODY)
    drawSpacedText(ctx, 'ADVENTUR NEXT', center, 190, 8)
  }

  ctx.fillStyle = GOLD
  setFont(ctx, 600, 27, BODY)
  drawSpacedText(ctx, 'LIVE • LOVE • HIKE', center, 326, 10)

  ctx.fillStyle = CREAM
  setFont(ctx, 700, 84, DISPLAY)
  drawSpacedText(ctx, 'CERTIFICATE OF ACHIEVEMENT', center, 438, 5)
  drawDivider(ctx, center, 478, 720, 'rgba(233, 162, 59, 0.65)')

  ctx.fillStyle = SOFT
  setFont(ctx, 400, 31, BODY, true)
  ctx.fillText('This certificate is proudly presented to', center, 548)

  // Member name, shrunk only as much as a long name needs.
  ctx.fillStyle = CREAM
  fitText(ctx, content.memberName, 1940, 108, 56, 700, BODY)
  ctx.fillText(content.memberName, center, 668)
  drawDivider(ctx, center, 716, 520, 'rgba(233, 162, 59, 0.55)')

  ctx.fillStyle = SOFT
  setFont(ctx, 400, 30, BODY, true)
  ctx.fillText('In recognition of achieving', center, 790)

  ctx.fillStyle = SAND
  const title = fitWrapped(ctx, content.achievementTitle, 1900, 2, 80, 46, 700, DISPLAY)
  const titleLineHeight = title.size * 0.88
  const titleTop = title.lines.length > 1 ? 842 : 876
  title.lines.forEach((line, index) => {
    ctx.fillText(line, center, titleTop + index * titleLineHeight)
  })

  ctx.fillStyle = '#E7EDEF'
  setFont(ctx, 400, 34, BODY)
  const descriptionLines = wrapLines(ctx, content.description, 1760).slice(0, 3)
  const descriptionTop = title.lines.length > 1 ? 1022 : 1000
  descriptionLines.forEach((line, index) => {
    ctx.fillText(line, center, descriptionTop + index * 52)
  })

  drawDivider(ctx, center, 1196, 300, 'rgba(233, 162, 59, 0.42)')

  // Date and readable certificate number, in two balanced columns.
  const left = width * 0.335
  const right = width * 0.665
  ctx.strokeStyle = 'rgba(233, 162, 59, 0.3)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(center, 1228)
  ctx.lineTo(center, 1312)
  ctx.stroke()

  ctx.fillStyle = GOLD
  setFont(ctx, 600, 22, BODY)
  drawSpacedText(ctx, 'AWARDED ON', left, 1248, 4)
  drawSpacedText(ctx, 'CERTIFICATE REFERENCE', right, 1248, 4)

  ctx.fillStyle = CREAM
  setFont(ctx, 600, 40, BODY)
  ctx.fillText(content.awardedOn, left, 1302)
  fitText(ctx, content.reference, 760, 36, 24, 600, BODY)
  ctx.fillText(content.reference, right, 1302)

  ctx.strokeStyle = 'rgba(233, 162, 59, 0.45)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(center - 230, 1372)
  ctx.lineTo(center - 22, 1372)
  ctx.moveTo(center + 22, 1372)
  ctx.lineTo(center + 230, 1372)
  ctx.stroke()
  drawDiamond(ctx, center, 1372, 8, 'rgba(233, 162, 59, 0.9)')

  ctx.fillStyle = CREAM
  setFont(ctx, 600, 34, BODY)
  ctx.fillText(CERTIFICATE_SIGNOFF, center, 1434)

  ctx.fillStyle = SAND
  setFont(ctx, 600, 28, BODY)
  drawSpacedText(ctx, 'ADVENTUR NEXT – LIVE • LOVE • HIKE', center, 1524, 6)

  return canvas
}

export async function renderCertificate(award: HallAward): Promise<HTMLCanvasElement> {
  return renderCanvas(certificateContent(award))
}

export async function certificatePreviewDataUrl(award: HallAward): Promise<string> {
  const canvas = await renderCertificate(award)
  return canvas.toDataURL('image/jpeg', 0.92)
}

function canvasJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error('The certificate image could not be created.'))
        return
      }
      resolve(new Uint8Array(await blob.arrayBuffer()))
    }, 'image/jpeg', 0.96)
  })
}

export async function downloadCertificatePdf(award: HallAward): Promise<void> {
  const canvas = await renderCertificate(award)
  const jpeg = await canvasJpeg(canvas)
  const pdf = buildCertificatePdf(jpeg, canvas.width, canvas.height)
  const blob = new Blob([pdf as BlobPart], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = certificateContent(award).fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export async function printCertificate(award: HallAward): Promise<void> {
  const dataUrl = await certificatePreviewDataUrl(award)
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.position = 'fixed'
  frame.style.right = '0'
  frame.style.bottom = '0'
  frame.style.width = '0'
  frame.style.height = '0'
  frame.style.border = '0'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc) {
    frame.remove()
    throw new Error('The print preview could not be opened.')
  }
  doc.open()
  doc.write(
    `<!doctype html><html><head><title>ADVENTUR NEXT Certificate</title>` +
      `<style>@page { size: A4 landscape; margin: 0; } html, body { margin: 0; padding: 0; width: 297mm; height: 210mm; background: #082B3D; } ` +
      `img { display: block; width: 297mm; height: 210mm; object-fit: contain; }</style></head>` +
      `<body><img src="${dataUrl}" alt="ADVENTUR NEXT certificate"></body></html>`,
  )
  doc.close()
  const image = doc.querySelector('img')
  const finish = () => {
    try {
      frame.contentWindow?.focus()
      frame.contentWindow?.print()
    } finally {
      setTimeout(() => frame.remove(), 1_000)
    }
  }
  if (image?.complete) finish()
  else if (image) image.onload = finish
  else finish()
}
