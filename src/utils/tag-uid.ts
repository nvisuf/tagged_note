import { pinyin } from 'pinyin-pro'

const RUSSIAN_TO_LATIN: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
}

function transliterateRussian(input: string): string {
  let out = ''
  for (const ch of input) {
    const mapped = RUSSIAN_TO_LATIN[ch]
    out += mapped !== undefined ? mapped : ch
  }
  return out
}

export function generateSlugFromName(name: string): string {
  const lowered = name.trim().toLowerCase()
  if (!lowered) return ''
  const cyrillicConverted = transliterateRussian(lowered)
  const segments = pinyin(cyrillicConverted, {
    toneType: 'none',
    type: 'array',
    nonZh: 'consecutive',
  })
  return segments
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
}

export function createTempEntityUid(prefix: 'tag_' | 'preset_'): string {
  return `${prefix}tmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
}

export function isAutoTempUid(id: string, prefix: 'tag_' | 'preset_'): boolean {
  return id.startsWith(`${prefix}tmp_`)
}

export function generateUniqueEntityUid(
  prefix: 'tag_' | 'preset_',
  name: string,
  existingIds: Iterable<string>
): string {
  const slug = generateSlugFromName(name)
  if (!slug) {
    return `${prefix}${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
  }

  const existing = existingIds instanceof Set ? existingIds : new Set(existingIds)
  const direct = `${prefix}${slug}`
  if (!existing.has(direct)) {
    return direct
  }

  const trailingNumMatch = slug.match(/^(.*)_(\d+)$/)
  const base = trailingNumMatch ? trailingNumMatch[1] : slug
  let counter = trailingNumMatch ? Number.parseInt(trailingNumMatch[2], 10) + 1 : 1
  while (existing.has(`${prefix}${base}_${counter}`)) {
    counter += 1
  }
  return `${prefix}${base}_${counter}`
}
