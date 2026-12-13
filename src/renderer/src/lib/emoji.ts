import type { EmojiData, EmojiDataResolver } from 'frimousse'

// Emoji data ships with the app (no CDN fetch), so the picker works on an offline mesh.
// Mirrors frimousse's default Emojibase mapping.

const TONES = ['light', 'medium-light', 'medium', 'medium-dark', 'dark'] as const
/** Cap to an Emoji version that common system fonts render (Noto Color Emoji on Linux). */
const MAX_VERSION = 15.1

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

interface RawEmoji {
  emoji: string
  label: string
  group?: number
  subgroup?: number
  order?: number
  version: number
  tags?: string[]
  skins?: Array<{ emoji: string; tone: number | number[] }>
}

let cached: Promise<EmojiData> | null = null

export const resolveEmojiData: EmojiDataResolver = () => {
  cached ??= (async () => {
    const [{ default: data }, { default: messages }] = await Promise.all([
      import('emojibase-data/en/data.json'),
      import('emojibase-data/en/messages.json'),
    ])
    const flag = messages.subgroups.find((s) => s.key === 'country-flag')
    const categories = messages.groups
      .filter((g) => g.key !== 'component')
      .map((g) => ({ index: g.order, label: cap(g.message) }))
    const skinTones = Object.fromEntries(messages.skinTones.map((t) => [t.key, cap(t.message)])) as EmojiData['skinTones']
    const emojis = (data as RawEmoji[])
      .filter((e) => e.group !== undefined && e.group !== 2 && e.version <= MAX_VERSION)
      .map((e) => {
        const skins: Record<string, string> = {}
        for (const s of e.skins ?? []) if (typeof s.tone === 'number') skins[TONES[s.tone - 1]] = s.emoji
        return {
          emoji: e.emoji,
          category: e.group!,
          version: e.version,
          label: cap(e.label),
          tags: e.tags ?? [],
          countryFlag: flag && e.subgroup === flag.order ? (true as const) : undefined,
          skins: e.skins?.length ? (skins as EmojiData['emojis'][number]['skins']) : undefined,
        }
      })
    return { locale: 'en', emojis, categories, skinTones }
  })()
  return cached
}
