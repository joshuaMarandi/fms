/** Table headings in sentence case everywhere (screen, Excel, PDF, CSV): "Reg no", "Current odometer". */
export function sentenceCase(s: string): string {
  return s.toLowerCase().replace(/^(\s*)(\S)/, (_, sp: string, c: string) => sp + c.toUpperCase());
}
