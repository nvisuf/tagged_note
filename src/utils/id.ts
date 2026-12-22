export function generateBlockId(): string {
  return `block_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`
}
