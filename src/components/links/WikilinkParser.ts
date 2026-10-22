export function extractWikilinks(text: string): string[] {
  if (!text) return []
  const matches = text.matchAll(/\[\[([^\]]+)\]\]/g)
  const results: string[] = []
  for (const m of matches) {
    if (m[1]?.trim()) {
      results.push(m[1].trim())
    }
  }
  return results
}

export function formatWikilink(title: string): string {
  return `[[${title}]]`
}
