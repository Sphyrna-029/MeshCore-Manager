import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

/** QR codes stay black on white in both themes so phone cameras can read them. */
export function QrCode({ value, size = 220 }: { value: string; size?: number }) {
  const [svg, setSvg] = useState('')
  useEffect(() => {
    QRCode.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then(setSvg)
      .catch(() => setSvg(''))
  }, [value])
  return (
    <div
      className="overflow-hidden rounded-md border bg-white p-2"
      style={{ width: size, height: size }}
      role="img"
      aria-label="QR code"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
