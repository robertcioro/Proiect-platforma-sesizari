import QRCode from 'qrcode';

/** Codul QR ca SVG (se mărește fără să se strice la tipar). Textul e o adresă a portalului. */
export function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
}

/** Adresa formularului de sesizare al instituției, în portalul cetățenilor. */
export function reportFormUrl(portal: string, slug: string): string {
  return `${portal}/${slug}/sesizare-noua`;
}
