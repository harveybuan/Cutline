// The languages of the interface, each by its own name.
export const LANGUAGES = [
  ['en', 'English'],
  ['id', 'Bahasa Indonesia'],
  ['bs', 'Bosanski'],
  ['cs', 'Čeština'],
  ['de', 'Deutsch'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['it', 'Italiano'],
  ['pl', 'Polski'],
  ['pt-br', 'Português (Brasil)'],
  ['sv', 'Svenska'],
  ['tr', 'Türkçe'],
  ['ru', 'Русский'],
  ['uk', 'Українська'],
  ['hi', 'हिन्दी'],
  ['ja', '日本語'],
  ['zh-cn', '简体中文'],
  ['zh-tw', '繁體中文（台灣）'],
  ['ko', '한국어'],
] as const;
export type Language = (typeof LANGUAGES)[number][0];
