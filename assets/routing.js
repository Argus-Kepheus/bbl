const LANGUAGE_ID = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;
const LANGUAGE_PART = "[a-z]{2,3}(?:-[a-z0-9]{2,8})*";
const READ_ROUTE = new RegExp(
  "^read/(" + LANGUAGE_PART + "(?:\\+" + LANGUAGE_PART + "){0,2})/([1-3]?[A-Z]{2,3})/(\\d+)(?:/(\\d+)(?:-(\\d+))?)?(?:\\?ui=(" + LANGUAGE_PART + "))?$"
);

export function isLanguageCode(language) {
  return LANGUAGE_ID.test(String(language ?? ""));
}

export function normalizeReadingLanguages(languages) {
  return [...new Set(languages)].filter(isLanguageCode).slice(0, 3);
}

export function parseRoute(hash) {
  const raw = String(hash ?? "").replace(/^#/, "");
  if (!raw || raw === "home") return { view: "home" };
  const match = raw.match(READ_ROUTE);
  if (!match) return { view: "home" };
  const langs = normalizeReadingLanguages(match[1].split("+"));
  return langs.length
    ? { view: "reader", langs, uiLang: match[6] || null, book: match[2], chapter: Number(match[3]),
        ...(match[4] ? { verse: Number(match[4]), verseEnd: Number(match[5] || match[4]) } : {}) }
    : { view: "home" };
}

// Chapter pages: <language>/<book slug>/<chapter>/#<verse>[-<end>], relative to the site root.
const PAGE_PATH = new RegExp("^(" + LANGUAGE_PART + ")/(?:([a-z0-9-]+)/(?:(\\d+)/)?)?(?:index\\.html)?$");

export function parsePagePath(path, hash = "") {
  if (/^#(home$|read\/)/.test(hash)) return null;
  const match = String(path ?? "").match(PAGE_PATH);
  if (!match) return null;
  const verse = String(hash).match(/^#(\d+)(?:-(\d+))?$/);
  return { lang: match[1], slug: match[2] || null, chapter: match[3] ? Number(match[3]) : null,
    ...(match[3] && verse ? { verse: Number(verse[1]), verseEnd: Number(verse[2] || verse[1]) } : {}) };
}

export function buildPagePath(lang, slug, chapter, verse = null, verseEnd = null) {
  return `${lang}/${slug}/${chapter}/${verse ? `#${verse}${verseEnd > verse ? `-${verseEnd}` : ""}` : ""}`;
}

export function buildReadHash(langs, book, chapter, uiLang = null, verse = null, verseEnd = null) {
  const normalized = normalizeReadingLanguages(langs);
  const ui = uiLang && uiLang !== normalized[0] ? `?ui=${uiLang}` : "";
  const passage = verse ? `/${verse}${verseEnd > verse ? `-${verseEnd}` : ""}` : "";
  return `#read/${normalized.join("+")}/${book}/${chapter}${passage}${ui}`;
}
