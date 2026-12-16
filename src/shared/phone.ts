export function normalizePhone(value: string | null | undefined): string | null {
  if (!value) return null
  const compact = String(value).replace(/[\s().-]/g, '')
  return compact || null
}

export function internationalPhone(value: string | null | undefined): boolean {
  if (!value) return false
  return /^\+[1-9]\d{7,14}$/.test(value)
}
