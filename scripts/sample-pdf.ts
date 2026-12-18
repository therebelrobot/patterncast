import { writeFileSync } from 'node:fs'

/**
 * A small one-page PDF with real pattern geometry — a stroked piece outline, a grainline, a
 * filled square and some text — written by hand so the repo carries no binary fixture. Used
 * to check that line-only extraction keeps the lines, outlines the fill, drops the text and
 * ignores the page background.
 */

const CONTENT = `1 w
0 0 0 RG
72 400 m 360 400 l 360 700 l 72 700 l h S
72 550 m 360 550 l S
0.2 0.2 0.2 rg
400 400 60 60 re f
BT /F1 14 Tf 72 380 Td (Front bodice) Tj ET`

export function buildSamplePatternPdf(): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${CONTENT.length} >>\nstream\n${CONTENT}\nendstream`
  ]

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })

  const xrefOffset = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`

  return new TextEncoder().encode(pdf)
}

if (process.argv[1]?.endsWith('sample-pdf.ts')) {
  const target = process.argv[2] ?? 'sample-pattern.pdf'
  writeFileSync(target, buildSamplePatternPdf())
  console.log(`wrote ${target}`)
}

/**
 * A one-page PDF with two named optional-content layers: "Size 40" is on by default and
 * "Size 44" is off. Each layer holds one stroked line with a different length, so a cast that
 * honours the layer state shows one line by default and both when both layers are on.
 */
export function buildLayeredPatternPdf(): Uint8Array {
  const content = `1 w
0 0 0 RG
/OC /L1 BDC
72 400 m 360 400 l S
EMC
/OC /L2 BDC
72 500 m 360 500 l S
EMC`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [6 0 R 7 0 R] /D << /Name (Layers) /Order [6 0 R 7 0 R] /ON [6 0 R] /OFF [7 0 R] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Properties << /L1 6 0 R /L2 7 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /OCG /Name (Size 40) >>',
    '<< /Type /OCG /Name (Size 44) >>'
  ]

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })

  const xrefOffset = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`

  return new TextEncoder().encode(pdf)
}
