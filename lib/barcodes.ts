export function barcodeKey(value:string) {
  const code = value.trim();
  return /^(?:\d{8}|\d{12,14})$/.test(code) ? code.padStart(14,"0") : code.toUpperCase();
}
