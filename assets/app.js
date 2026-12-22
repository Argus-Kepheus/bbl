import { readPreference, writePreference, readLastLocation } from "./preferences.js";
import { createJSONLoader } from "./jsonCache.js";
import { prepareParallelLayout } from "./parallelLayout.js";
import { normalizeSpeechContent, highlightSpeech } from "./wordsOfJesus.js";
import { addFootnotes, bindFootnotes } from "./footnotes.js";
import { captureReadingPosition, restoreReadingPosition, prepareReadingFonts } from "./readingPosition.js";
import { parseReference, locateReference } from "./reference.js";
import { buildPagePath, buildReadHash, isLanguageCode, normalizeReadingLanguages, parsePagePath, parseRoute } from "./routing.js";

const ROOT = new URL("../", import.meta.url);
// Public site address when the build has chapter pages; without it the reader keeps
// every address in the hash.
const SITE = document.documentElement.dataset.chapterPages;
// Addresses change without reloading, so relative resources must be resolved first.
if(SITE) document.querySelectorAll("link[rel=icon], link[rel=manifest], link[rel=stylesheet]").forEach(link=>link.setAttribute("href",link.href));
const UI_LANGS = ["pt", "es", "en"];
const MAX_READING_LANGUAGES = 3;
const DEFAULT_LOCATION = { book: "GEN", chapter: 1 };
const MIN_SCRIPTURE_FONT_SIZE = 10;
const DEFAULT_SCRIPTURE_FONT_SIZE = 20;
const MAX_SCRIPTURE_FONT_SIZE = 40;
const state = { uiLang: "pt", readLangs: [], readingLanguages: [], theme: "classic", scriptureFontSize: DEFAULT_SCRIPTURE_FONT_SIZE, manifests: {}, locales: {} };
let navigationRevision = 0;
let renderedRoute = null;
let openIndexBook = null;
let lastScrollY = 0;

const $ = (id) => document.getElementById(id);
const els = {
  main: $("main-content"), skip: $("skip-link"), home: $("home-view"), readerView: $("reader-view"), error: $("error-view"), reader: $("reader"),
  book: $("book-select"), chapter: $("chapter-select"), language: $("language-select"), theme: $("theme-toggle"),
  title: $("book-title"), chapterTitle: $("chapter-title"), testament: $("testament-label"),
  ot: $("ot-books"), nt: $("nt-books"), prev: $("prev-chapter"), next: $("next-chapter"), continueBtn: $("continue-reading"),
  chapterLinks: $("chapter-links"),
  parallel: $("parallel-switcher"), parallelOptions: $("parallel-language-options"), parallelSingle: $("parallel-single"), chapterNav: $("chapter-navigation"),
  fontSlider: $("font-size-slider"), readingTools: $("reading-tools"), textSize: $("text-size-toggle"),
  searchToggle: $("reference-toggle"), search: $("reference-panel"), searchInput: $("reference-input"), searchMessage: $("reference-message"), searchChoices: $("reference-choices"),
  verseActions: $("verse-actions"), verseLabel: $("verse-actions-label"), copyVerse: $("copy-verse-link"), clearVerse: $("clear-verse")
};

function preferredLanguage() {
  const saved = readPreference("ak-bible-language");
  if (UI_LANGS.includes(saved)) return saved;
  const browser = (navigator.language || "pt").slice(0,2).toLowerCase();
  return UI_LANGS.includes(browser) ? browser : "pt";
}
function preferredTheme() {
  const saved = readPreference("ak-bible-theme");
  if (["classic","classic-dark"].includes(saved)) return saved;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "classic-dark" : "classic";
}
function preferredScriptureFontSize() {
  const saved = Number(readPreference("ak-bible-scripture-font-size"));
  return Number.isFinite(saved) && saved >= MIN_SCRIPTURE_FONT_SIZE && saved <= MAX_SCRIPTURE_FONT_SIZE
    ? saved : DEFAULT_SCRIPTURE_FONT_SIZE;
}
function sliderValueFromFontSize(size) {
  return size <= DEFAULT_SCRIPTURE_FONT_SIZE
    ? Math.round((size - DEFAULT_SCRIPTURE_FONT_SIZE) * 10)
    : Math.round((size - DEFAULT_SCRIPTURE_FONT_SIZE) * 5);
}
function fontSizeFromSlider(value) {
  const offset = Number(value);
  return offset <= 0
    ? DEFAULT_SCRIPTURE_FONT_SIZE + offset / 10
    : DEFAULT_SCRIPTURE_FONT_SIZE + offset / 5;
}
function applyScriptureFontSize() {
  document.documentElement.style.setProperty("--scripture-font-size", `${state.scriptureFontSize}px`);
  writePreference("ak-bible-scripture-font-size", String(state.scriptureFontSize));
  els.fontSlider.value = String(sliderValueFromFontSize(state.scriptureFontSize));
  els.fontSlider.setAttribute("aria-valuetext", `${state.scriptureFontSize}px`);
}
const getJSON = createJSONLoader((path,options)=>fetch(new URL(path,ROOT),options));
async function loadLanguageIndex() {
  const index=await getJSON("data/index.json");
  state.readingLanguages=[...new Set((index.languages || []).map(item=>item.language).filter(isLanguageCode))];
  if(!state.readingLanguages.length) throw new Error("No reading languages declared in data/index.json");
  if(!UI_LANGS.some(lang=>state.readingLanguages.includes(lang))) throw new Error("No common interface and reading language");
}
async function ensureLocale(lang) {
  if(!UI_LANGS.includes(lang)) throw new Error(`Unsupported interface language: ${lang}`);
  if(!state.locales[lang]) state.locales[lang]=await getJSON(`locales/${lang}.json`);
}
async function ensureManifest(lang) {
  if(!state.readingLanguages.includes(lang)) throw new Error(`Unsupported reading language: ${lang}`);
  if(!state.manifests[lang]) state.manifests[lang]=await getJSON(`data/${lang}/manifest.json`);
}
function defaultReadingLanguage() {
  return state.readingLanguages.includes(state.uiLang) ? state.uiLang
    : (state.readLangs.find(lang=>state.readingLanguages.includes(lang)) || state.readingLanguages[0]);
}
function navigationLanguage() {
  return state.readingLanguages.includes(state.uiLang) ? state.uiLang : defaultReadingLanguage();
}
function locale() { return state.locales[state.uiLang]; }
function manifest(lang=defaultReadingLanguage()) { return state.manifests[lang]; }
function renderLanguageControls() {
  els.language.replaceChildren(...UI_LANGS.filter(lang=>state.readingLanguages.includes(lang)).map(lang=>{
    const option=document.createElement("option"); option.value=lang; option.textContent=lang.toUpperCase(); return option;
  }));
  els.parallelOptions.replaceChildren(...state.readingLanguages.map(lang=>{
    const label=document.createElement("label");
    const input=document.createElement("input"); input.type="checkbox"; input.name="parallel-language"; input.value=lang;
    const text=document.createElement("span"); text.textContent=lang.toUpperCase();
    label.append(input,document.createTextNode(" "),text); return label;
  }));
}
function translate(lang,key,vars={}) {
  let s = state.locales[lang]?.[key] ?? key;
  for (const [k,v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}
function t(key, vars={}) { return translate(state.uiLang,key,vars); }
function updatePageMetadata(title=locale().title,description=locale().description,path="") {
  document.title = title;
  if(SITE) {
    const canonical=document.querySelector('link[rel="canonical"]');
    if(canonical.href!==SITE+path) document.querySelectorAll('link[rel="alternate"][hreflang]').forEach(link=>link.remove());
    canonical.href=SITE+path;
    document.querySelector('meta[property="og:url"]').setAttribute("content",SITE+path);
  }
  for(const selector of ['meta[property="og:title"]','meta[name="twitter:title"]']) {
    document.querySelector(selector)?.setAttribute("content",title);
  }
  for(const selector of ['meta[name="description"]','meta[property="og:description"]','meta[name="twitter:description"]']) {
    document.querySelector(selector)?.setAttribute("content",description);
  }
  document.querySelector('meta[property="og:locale"]')?.setAttribute("content",{pt:"pt_BR",es:"es_ES",en:"en_US"}[state.uiLang]);
  document.querySelector('meta[property="og:site_name"]')?.setAttribute("content",locale().heroTitle);

  const structured=document.getElementById("site-structured-data");
  if(structured) {
    const data=JSON.parse(structured.textContent);
    for(const node of data["@graph"]) {
      if(node["@type"]==="WebSite") {
        node.name=locale().heroTitle;
        node.description=locale().description;
      }
      if(node["@type"]==="WebPage") {
        node.name=title;
        node.description=description;
        node.inLanguage=locale().langTag;
        if(SITE) node.url=SITE+path;
      }
    }
    structured.textContent=JSON.stringify(data).replaceAll("<","\\u003c");
  }

}
function applyLocale() {
  document.documentElement.lang = locale().langTag;
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-aria]").forEach(el => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  document.querySelectorAll("[data-i18n-title]").forEach(el => { el.title = t(el.dataset.i18nTitle); });
}
function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  writePreference("ak-bible-theme", state.theme);
  els.theme.setAttribute("aria-pressed", String(state.theme === "classic-dark"));
  document.querySelector('meta[name="theme-color"]').setAttribute("content", state.theme === "classic" ? "#FAF9F6" : "#151515");
}
function route() { return routeFrom(location); }
function pagePath(url) {
  return SITE && url.href.startsWith(ROOT.href) ? parsePagePath(url.pathname.slice(ROOT.pathname.length),url.hash) : null;
}
function routeFrom(url) {
  const page=pagePath(url);
  if(!page || !state.readingLanguages.includes(page.lang)) return parseRoute(url.hash);
  const book=page.slug && manifest(page.lang)?.books.find(item=>item.slug===page.slug);
  if(!page.chapter || !book) return { view:"home", lang:page.lang, book:book?.code };
  return { view:"reader", langs:[page.lang], uiLang:null, book:book.code, chapter:page.chapter,
    ...(page.verse ? { verse:page.verse, verseEnd:page.verseEnd } : {}) };
}
// One language has a page of its own; parallel reading stays in the hash.
function address(langs,code,chapter,uiLang=null,verse=null,verseEnd=null) {
  const hash=buildReadHash(langs,code,chapter,uiLang,verse,verseEnd);
  if(!SITE) return hash;
  const [lang,...others]=normalizeReadingLanguages(langs);
  const slug=!others.length && (!uiLang || uiLang===lang) && bookByCode(code,lang)?.slug;
  return ROOT.href+(slug ? buildPagePath(lang,slug,chapter,verse,verseEnd) : hash);
}
function visit(target) {
  if(!SITE) {
    if(location.hash===target) handleRoute(); else location.hash=target;
    return;
  }
  if(target!==location.href) history.pushState(null,"",target);
  handleRoute();
}
function bookByCode(code,lang=defaultReadingLanguage()) { return manifest(lang)?.books.find(b => b.code === code); }
function fillBookSelect(selected) {
  els.book.innerHTML = "";
  for (const b of manifest(navigationLanguage()).books) {
    const o = document.createElement("option"); o.value=b.code; o.textContent=b.name; o.selected=b.code===selected; els.book.append(o);
  }
}
function fillChapterSelect(book, selected) {
  els.chapter.innerHTML = "";
  for (let n=1;n<=book.chapters;n++) { const o=document.createElement("option");o.value=n;o.textContent=n;o.selected=n===selected;els.chapter.append(o); }
}
function renderBookIndex() {
  els.ot.innerHTML = ""; els.nt.innerHTML = "";
  for (const b of manifest(navigationLanguage()).books) {
    const btn=document.createElement("button"); btn.className="book-link"; btn.type="button"; btn.textContent=b.name; btn.dataset.book=b.code;
    const grid=b.testament === "OT" ? els.ot : els.nt;
    grid.append(btn);
    // One-chapter books open directly; the others offer their chapters first.
    if(b.chapters===1) { btn.addEventListener("click",()=>navigateTo(b.code,1)); continue; }
    btn.setAttribute("aria-expanded","false");
    btn.addEventListener("click",()=>toggleBookChapters(openIndexBook===b.code ? null : b.code));
  }
  toggleBookChapters(openIndexBook);
}
function toggleBookChapters(code) {
  document.getElementById("index-chapters")?.remove();
  document.querySelectorAll(".book-link[aria-expanded]").forEach(btn=>{
    btn.setAttribute("aria-expanded",String(btn.dataset.book===code)); btn.removeAttribute("aria-controls");
  });
  const book=code && bookByCode(code,navigationLanguage());
  openIndexBook=book ? code : null;
  if(!book) return;
  const btn=document.querySelector(`.book-link[data-book="${code}"]`);
  const panel=document.createElement("div"); panel.id="index-chapters"; panel.className="index-chapters";
  panel.setAttribute("role","group"); panel.setAttribute("aria-label",t("chooseChapter",{book:book.name}));
  for(let n=1;n<=book.chapters;n++) {
    const link=document.createElement("a"); link.className="index-chapter"; link.textContent=n;
    link.href=address([defaultReadingLanguage()],code,n);
    link.setAttribute("aria-label",`${book.name} ${n}`); panel.append(link);
  }
  btn.setAttribute("aria-controls",panel.id); btn.after(panel);
}
function setTextSizeOpen(open) {
  els.readingTools.hidden=!open; els.textSize.setAttribute("aria-expanded",String(open));
}
function showChapterNav() {
  els.chapterNav.classList.remove("is-retracted"); lastScrollY=Math.max(0,scrollY);
}
// The bottom bar gives way while the reader moves forward and returns when
// scrolling back, at the end of the page or on keyboard focus.
function updateChapterNav() {
  const y=Math.max(0,scrollY), delta=y-lastScrollY;
  const atEnd=y+innerHeight>=document.documentElement.scrollHeight-48;
  if(y<48 || atEnd) { showChapterNav(); return; }
  if(Math.abs(delta)<12) return;
  lastScrollY=y;
  const keyboardFocus=els.chapterNav.querySelector(":focus-visible");
  if(delta>0 && !keyboardFocus) { setTextSizeOpen(false); els.chapterNav.classList.add("is-retracted"); }
  else els.chapterNav.classList.remove("is-retracted");
}
function setVisible(view) {
  els.home.hidden=view!=="home"; els.readerView.hidden=view!=="reader"; els.error.hidden=view!=="error";
  els.textSize.hidden=view!=="reader"; setTextSizeOpen(false); setSearchOpen(false); els.verseActions.hidden=true;
  els.prev.hidden=view!=="reader"; els.next.hidden=view!=="reader";
  document.body.classList.toggle("reading-active",view==="reader");
}
function navigateTo(book, chapter, langs=state.readLangs, uiLang=state.uiLang) {
  visit(address(langs,book,chapter,uiLang));
}
function setSearchOpen(open) {
  els.search.hidden=!open; els.searchToggle.setAttribute("aria-expanded",String(open));
  if(!open) return;
  setTextSizeOpen(false); showSearchResult("");
  els.searchInput.focus({preventScroll:true}); els.searchInput.select();
}
function showSearchResult(message,choices=[]) {
  els.searchMessage.textContent=message; els.searchChoices.replaceChildren(...choices);
}
async function openReference(reference,code) {
  const lang=defaultReadingLanguage(), book=bookByCode(code,lang), target=locateReference(reference,book);
  if(target.chapter<1 || target.chapter>book.chapters) {
    showSearchResult(t("searchLastChapter",{book:book.name,n:book.chapters})); return;
  }
  if(target.verse!==null) {
    const data=await getJSON(`data/${lang}/books/${code}/${target.chapter}.json`);
    const last=lastVerse(data.content);
    if(target.verse<1 || target.verse>last) {
      showSearchResult(t("searchLastVerse",{passage:`${book.name} ${target.chapter}`,n:last})); return;
    }
    target.end=target.end && Math.min(target.end,last);
  }
  setSearchOpen(false);
  visit(address(state.readLangs,code,target.chapter,state.uiLang,target.verse,target.end));
}
function lastVerse(nodes) {
  let last=0;
  for(const node of nodes || []) {
    if(!node || typeof node!=="object") continue;
    if(node.type==="verse") last=Math.max(last,Number.parseInt(node.number,10) || 0);
    last=Math.max(last,lastVerse(node.content));
  }
  return last;
}
async function submitReference() {
  const text=els.searchInput.value;
  await Promise.all(state.readingLanguages.map(ensureManifest));
  const languages=[navigationLanguage(),...state.readingLanguages.filter(lang=>lang!==navigationLanguage())];
  const reference=parseReference(text,Object.fromEntries(languages.map(lang=>[lang,manifest(lang).books])),languages);
  if(!reference.codes.length) { showSearchResult(t("searchUnknown")); return; }
  if(reference.codes.length===1) { await openReference(reference,reference.codes[0]); return; }
  showSearchResult(t("searchChoose"),reference.codes.map(code=>{
    const choice=document.createElement("button"); choice.type="button"; choice.className="small-button";
    choice.textContent=bookByCode(code,navigationLanguage()).name;
    choice.addEventListener("click",()=>openReference(reference,code).catch(searchFailed)); return choice;
  }));
}
function searchFailed(error) { console.error(error); showSearchResult(t("loadErrorTitle")); }
function markVerses(verse,verseEnd=verse) {
  let first=null;
  for(const column of els.reader.querySelectorAll(".scripture-column")) {
    let current=0;
    for(const block of column.querySelectorAll(".scripture-verse, .scripture-continuation")) {
      const number=block.querySelector(".verse-number");
      if(number) current=Number.parseInt(number.dataset.verse,10);
      const marked=Boolean(verse) && current>=verse && current<=verseEnd;
      block.classList.toggle("verse-marked",marked);
      if(marked) first??=block;
    }
  }
  return first;
}
// Show the verse at once; settle it again if a late font moved the lines and the
// reader has not scrolled meanwhile.
function anchorVerse(block,revision) {
  block.scrollIntoView({block:"start",behavior:"instant"});
  const top=scrollY;
  document.fonts.ready.then(()=>{
    if(revision===navigationRevision && scrollY===top && block.isConnected) block.scrollIntoView({block:"start",behavior:"instant"});
  });
}
// Selecting a verse number updates the address without rendering the chapter again.
function selectVerse(verse) {
  const r=route();
  if(r.view!=="reader") return;
  history.replaceState(history.state,"",address(state.readLangs,r.book,r.chapter,state.uiLang,verse));
  markVerses(verse);
  els.verseActions.hidden=!verse; els.copyVerse.textContent=t("copyLink");
  if(!verse) return;
  setTextSizeOpen(false); setSearchOpen(false); showChapterNav();
  els.verseLabel.textContent=`${bookByCode(r.book,navigationLanguage()).name} ${r.chapter}:${verse}`;
}
function bindSwipe() {
  let start=null;
  els.readerView.addEventListener("touchstart",event=>{
    const touch=event.touches[0];
    // Leave screen edges to the browser's own back gesture, and wide parallel
    // columns to their horizontal scrolling.
    start=event.touches.length===1 && touch.clientX>24 && touch.clientX<innerWidth-24 &&
      !readerScrollsSideways() && (visualViewport?.scale ?? 1)<1.01
      ? { x:touch.clientX, y:touch.clientY, time:event.timeStamp } : null;
  },{passive:true});
  els.readerView.addEventListener("touchend",event=>{
    if(!start || event.touches.length) { start=null; return; }
    const touch=event.changedTouches[0], dx=touch.clientX-start.x, dy=touch.clientY-start.y;
    const quick=event.timeStamp-start.time<600; start=null;
    if(!quick || Math.abs(dx)<70 || Math.abs(dx)<2*Math.abs(dy) || String(getSelection())) return;
    (dx<0 ? els.next : els.prev).click();
  },{passive:true});
  els.readerView.addEventListener("touchcancel",()=>{start=null;},{passive:true});
}
// Only the parallel grid scrolls; a single column may overflow by its own margins.
function readerScrollsSideways() { return state.readLangs.length>1 && els.reader.scrollWidth>els.reader.clientWidth+1; }
function flattenText(node) {
  if (typeof node === "string") return node;
  if (!node || typeof node !== "object") return "";
  if (node.type === "note") return "";
  return (node.content || []).map(flattenText).join("");
}
function renderInline(node, parent, lang) {
  if (typeof node === "string") { parent.append(document.createTextNode(node)); return; }
  if (!node || typeof node !== "object") return;
  if (node.type === "verse" || node.type === "note") return;
  if (node.type === "char") {
    const span=document.createElement("span"); span.className=`char-${node.marker || "generic"}`;
    (node.content || []).forEach(x=>renderInline(x,span,lang)); parent.append(span); return;
  }
  (node.content || []).forEach(x=>renderInline(x,parent,lang));
}
function appendVerseNumber(parent,node,lang) {
  const s=document.createElement("sup"); s.className="verse-number"; s.id=`${lang}-v-${node.number}`;
  s.dataset.verse=String(node.number);
  s.textContent=node.number; parent.append(s);
}
function renderVerseSequence(content, container, lang, extraClass="") {
  let current=null;
  let continuation=null;
  for (const node of content || []) {
    if (node && typeof node === "object" && node.type === "verse") {
      if (node.sid) {
        current=document.createElement("p");
        current.className=`scripture-verse${extraClass ? ` ${extraClass}` : ""}`;
        appendVerseNumber(current,node,lang);
        container.append(current);
      }
      continue;
    }
    if (!current) {
      if (!continuation) {
        continuation=document.createElement("p");
        continuation.className=`scripture-continuation${extraClass ? ` ${extraClass}` : ""}`;
        container.append(continuation);
      }
      renderInline(node,continuation,lang);
    } else {
      renderInline(node,current,lang);
    }
  }
  for (const p of [...container.querySelectorAll(":scope > .scripture-verse, :scope > .scripture-continuation")]) {
    if (!p.textContent.trim() && !p.querySelector(".verse-number")) p.remove();
  }
}
function renderNode(node, container, chapterNumber, lang) {
  if (!node || typeof node !== "object") return;
  if (node.type === "chapter" || node.type === "book") return;
  if (node.type === "para") {
    const marker=node.marker || "p";
    if (/^(s|ms|mr)/.test(marker)) {
      const h=document.createElement("h2");h.className="section-heading";h.textContent=(node.content || []).map(flattenText).join("").trim();
      if (h.textContent) container.append(h); return;
    }
    if (/^q/.test(marker)) {
      const d=document.createElement("div"); d.className=`poetry ${marker}`;
      renderVerseSequence(node.content,d,lang,"poetry-line");
      if (d.textContent.trim()) container.append(d); return;
    }
    if (["h","toc1","toc2","toc3","mt1","mt2"].includes(marker)) return;
    const block=document.createElement("div"); block.className=`scripture-prose para-${marker}`;
    renderVerseSequence(node.content,block,lang);
    if (block.textContent.trim() || block.querySelector(".verse-number")) container.append(block);
    return;
  }
  if (node.type === "table") {
    const block=document.createElement("div"); block.className="table-block"; block.textContent=flattenText(node); if(block.textContent.trim()) container.append(block);
  }
}
async function setUiLanguage(lang) {
  await ensureLocale(lang);
  if(state.readingLanguages.includes(lang)) await ensureManifest(lang);
  applyUiLanguage(lang);
}
function applyUiLanguage(lang) {
  state.uiLang=lang; writePreference("ak-bible-language",lang); els.language.value=lang;
  applyLocale(); renderBookIndex();
}
function setParallelChecks(langs) {
  els.parallel.dataset.active=String(langs.length>1);
  document.querySelectorAll('input[name="parallel-language"]').forEach(cb=>{
    const isBase=cb.value===state.uiLang;
    cb.disabled=isBase;
    cb.checked=isBase || langs.includes(cb.value);
    cb.parentElement.querySelector("span").textContent=
      `${cb.value.toUpperCase()}${isBase ? ` · ${t("baseLanguage")}` : ""}`;
  });
}
function selectedParallelLanguages() {
  const checked=[...document.querySelectorAll('input[name="parallel-language"]:checked:not(:disabled)')].map(x=>x.value);
  // Keep explicit extras in their current order; append newly checked translations.
  return [state.uiLang,...state.readLangs.slice(1).filter(lang=>checked.includes(lang) && lang!==state.uiLang),
    ...checked.filter(lang=>!state.readLangs.includes(lang) && lang!==state.uiLang)].slice(0,MAX_READING_LANGUAGES);
}
async function showHome(position=null,page={}) {
  if(page.lang && page.lang!==state.uiLang) await setUiLanguage(page.lang);
  const readingLang=defaultReadingLanguage();
  state.readLangs=[readingLang];
  await Promise.all([ensureManifest(readingLang),ensureManifest(navigationLanguage())]);
  setParallelChecks(state.readLangs); setVisible("home"); showChapterNav();
  const navigationManifest=manifest(navigationLanguage());
  fillBookSelect(navigationManifest.books[0]?.code); fillChapterSelect(navigationManifest.books[0],1);
  const last=readLastLocation(readingLang,manifest(readingLang).books);
  els.continueBtn.textContent = last ? t("continueReading") : t("startReading");
  els.continueBtn.onclick=()=>navigateTo(last?.book||DEFAULT_LOCATION.book,last?.chapter||DEFAULT_LOCATION.chapter,[readingLang]);
  renderedRoute={view:"home"};
  if(page.book) toggleBookChapters(page.book);
  const book=page.book && bookByCode(page.book,readingLang);
  updatePageMetadata(book ? t("bookPageTitle",{book:book.name}) : undefined,book ? t("bookDescription",{book:book.name}) : undefined,
    page.lang ? `${page.lang}/${book ? `${book.slug}/` : ""}` : "");
  if(position) restoreReadingPosition(els.home,position);
  else window.scrollTo({top:0,behavior:"instant"});
  if(book) document.querySelector(`.book-link[data-book="${book.code}"]`).scrollIntoView({block:"start",behavior:"instant"});
}
// Same text and limit as excerpt() in tools/chapter_pages.py.
function chapterExcerpt() {
  const blocks=els.reader.querySelector(".scripture-column").querySelectorAll(".scripture-verse, .scripture-continuation");
  const text=[...blocks].map(block=>[...block.childNodes].filter(node=>!node.classList?.contains("verse-number")).map(node=>node.textContent).join("")).join(" ").trim().replace(/\s+/g," ");
  if([...text].length<=150) return text;
  const cut=[...text].slice(0,151).join("");
  return cut.slice(0,cut.lastIndexOf(" ")).replace(/[ ,;:.]+$/,"")+"…";
}
function renderChapterLinks(prev,next) {
  els.chapterLinks.replaceChildren(...[[prev,"prev"],[next,"next"]].filter(([target])=>target).map(([target,rel])=>{
    const link=document.createElement("a"); link.rel=rel;
    link.href=address(state.readLangs,target.book,target.chapter,state.uiLang);
    link.textContent=`${bookByCode(target.book,navigationLanguage()).name} ${target.chapter}`; return link;
  }));
}
function neighboring(book,chapter,delta) {
  const books=manifest(state.readLangs[0] || defaultReadingLanguage()).books; let bi=books.findIndex(b=>b.code===book); if(bi<0)return null;
  let ch=chapter+delta;
  if(ch>=1 && ch<=books[bi].chapters)return {book,chapter:ch};
  bi+=delta>0?1:-1; if(bi<0||bi>=books.length)return null;
  const nb=books[bi]; return {book:nb.code,chapter:delta>0?1:nb.chapters};
}
function formatYearRange(value) {
  if(!value || value.from==null) return "";
  return value.to!=null && value.to!==value.from ? `${value.from}–${value.to}` : String(value.from);
}
function renderEditionFooter(lang,uiLang) {
  const edition=manifest(lang);
  const source=edition?.source_basis_metadata;
  if(!source) return null;
  const footer=document.createElement("footer"); footer.className="scripture-column-footer";
  footer.setAttribute("aria-label",translate(uiLang,"editionInformation",{language:lang.toUpperCase()}));

  const title=document.createElement("p"); title.className="edition-note-title";
  const strong=document.createElement("strong"); strong.textContent=`${lang.toUpperCase()} · Argus Kepheus`;
  title.append(strong,document.createTextNode(` · ${translate(uiLang,"revisionShort")} ${edition.revision}`));

  const basis=document.createElement("p"); basis.className="edition-note-basis";
  const basisLabel=document.createElement("span"); basisLabel.textContent=`${translate(uiLang,"textualBasis")}: `;
  const basisName=document.createElement("cite"); basisName.textContent=source.title;
  basis.append(basisLabel,basisName);

  const details=document.createElement("details"); details.className="edition-note-details";
  const summary=document.createElement("summary"); summary.textContent=translate(uiLang,"editorialDetails");
  details.append(summary);

  const publication=source.publication || {};
  const chronologyParts=[];
  const project=formatYearRange(publication.project_interval);
  const complete=formatYearRange(publication.complete_bible);
  if(project) chronologyParts.push(project);
  if(complete) chronologyParts.push(`${translate(uiLang,"completeBible")}: ${complete}`);
  if(chronologyParts.length) {
    const chronology=document.createElement("p"); chronology.className="edition-note-chronology";
    chronology.textContent=chronologyParts.join(" · ");
    details.append(chronology);
  }

  const rights=document.createElement("p"); rights.className="edition-note-rights";
  rights.textContent=source.rights_br?.status==="public-domain-currently"
    ? translate(uiLang,"rightsPublicDomainBrazil")
    : translate(uiLang,"rightsUnderReviewBrazil");
  details.append(rights);

  footer.append(title,basis,details);
  return footer;
}
async function renderLanguageColumn(lang,bookCode,chapter,uiLang) {
  await Promise.all([ensureManifest(lang),ensureLocale(lang)]);
  const b=bookByCode(bookCode,lang);
  const article=document.createElement("article"); article.className="scripture-column"; article.dataset.language=lang;
  article.lang=lang;
  const header=document.createElement("header"); header.className="scripture-column-header";
  const label=document.createElement("span"); label.className="scripture-lang-badge"; label.textContent=lang.toUpperCase();
  const title=document.createElement("strong"); title.textContent=b ? `${b.name} ${chapter}` : `${bookCode} ${chapter}`;
  header.append(label,title); article.append(header);
  if(!b || chapter<1 || chapter>b.chapters) {
    const p=document.createElement("p"); p.textContent=translate(uiLang,"loadErrorCopy"); article.append(p); return article;
  }
  const data=await getJSON(`data/${lang}/books/${bookCode}/${chapter}.json`);
  const body=document.createElement("div"); body.className="scripture-body";
  for(const node of normalizeSpeechContent(data.content,data.speech_normalization)) renderNode(node,body,chapter,lang);
  highlightSpeech(body,bookCode,data.speech,chapter,{
    jesus:translate(uiLang,"speechJesus"), jehovah:translate(uiLang,"speechJehovah"), melchizedek:translate(uiLang,"speechMelchizedek")
  },data.ambiguity);
  article.append(body);
  const editionFooter=renderEditionFooter(lang,uiLang);
  if(data.footnotes) addFootnotes(body,editionFooter || article,data.footnotes,lang,{
    title:translate(uiLang,"footnotes"), note:n=>translate(uiLang,"footnote",{n}), back:n=>translate(uiLang,"footnoteBack",{n}), older:translate(lang,"olderEditions")
  });
  if(editionFooter) article.append(editionFooter);
  return article;
}
async function showReader(bookCode,chapter,langs,uiLang,revision,verse,verseEnd) {
  const readLangs=[...new Set(langs)].filter(x=>state.readingLanguages.includes(x)).slice(0,MAX_READING_LANGUAGES);
  if(!readLangs.length) readLangs.push(defaultReadingLanguage());
  try {
    const displayLang=state.readingLanguages.includes(uiLang) ? uiLang : readLangs[0];
    await Promise.all([
      ensureLocale(uiLang),
      ...[...new Set([...readLangs,displayLang])].map(ensureManifest)
    ]);
    if(revision!==navigationRevision) return;
    const book=bookByCode(bookCode,displayLang);
    if(!book || chapter<1 || chapter>book.chapters) { renderedRoute=null; setVisible("error"); return; }
    const hydrating=Boolean(renderedRoute?.prerendered);
    const preserve=renderedRoute?.view==="reader" && renderedRoute.book===bookCode && renderedRoute.chapter===chapter;
    const [cols]=await Promise.all([
      Promise.all(readLangs.map(lang=>renderLanguageColumn(lang,bookCode,chapter,uiLang))),
      preserve && !hydrating ? prepareReadingFonts(state.scriptureFontSize)
        : hydrating || verse ? prepareReadingFonts(state.scriptureFontSize,["normal 400"]) : Promise.resolve()
    ]);
    if(revision!==navigationRevision) return;
    // Capture immediately before replacement, including any reading/scrolling
    // performed while the next translation was loading.
    const position=preserve && !verse ? captureReadingPosition(els.reader,readLangs[0]) : null;
    state.readLangs=readLangs;
    writePreference("ak-bible-reading-language",readLangs[0]);
    applyUiLanguage(uiLang);
    fillBookSelect(bookCode); fillChapterSelect(book,chapter); setParallelChecks(readLangs);
    const parallel=cols.length>1;
    els.reader.classList.toggle("parallel-aligned",parallel);
    els.reader.style.setProperty("--parallel-rows",String(parallel ? prepareParallelLayout(cols) : 1));
    els.reader.tabIndex=parallel ? 0 : -1;
    if(parallel) {
      els.reader.setAttribute("role","region");
      els.reader.setAttribute("aria-label",t("readingLanguages"));
    } else {
      els.reader.removeAttribute("role");
      els.reader.removeAttribute("aria-label");
    }
    els.reader.replaceChildren(...cols); els.reader.dataset.columns=String(cols.length);
    els.readerView.classList.toggle("parallel-active",cols.length>1);
    updatePageMetadata(t("chapterPageTitle",{book:book.name,chapter}),chapterExcerpt(),
      buildPagePath(readLangs[0],bookByCode(bookCode,readLangs[0]).slug,chapter));
    const target=address(readLangs,bookCode,chapter,uiLang,verse,verseEnd);
    if(SITE && target!==location.href) history.replaceState(history.state,"",target);
    els.title.textContent=book.name; els.chapterTitle.textContent=t("chapterLabel",{n:chapter}); els.testament.textContent=book.testament==="OT"?t("oldTestament"):t("newTestament");
    const prev=neighboring(bookCode,chapter,-1), next=neighboring(bookCode,chapter,1);
    renderChapterLinks(prev,next);
    els.prev.disabled=!prev; els.next.disabled=!next; els.prev.onclick=()=>prev&&navigateTo(prev.book,prev.chapter); els.next.onclick=()=>next&&navigateTo(next.book,next.chapter);
    writePreference(`ak-bible-last-${state.readLangs[0]}`,JSON.stringify({book:bookCode,chapter,langs:state.readLangs}));
    writePreference("ak-bible-parallel-languages",JSON.stringify(state.readLangs));
    setVisible("reader"); renderedRoute={view:"reader",book:bookCode,chapter};
    const marked=markVerses(verse,verseEnd);
    if(position) restoreReadingPosition(els.reader,position);
    else {
      // Focus moves here for assistive technology; the outline is for keyboard use.
      els.reader.classList.add("quiet-focus");
      els.reader.focus({preventScroll:true}); window.scrollTo({top:0,behavior:"instant"});
      if(marked) anchorVerse(marked,revision);
    }
    showChapterNav();
  } catch(err) {
    if(revision!==navigationRevision) return;
    console.error(err); renderedRoute=null; setVisible("error");
  }
}
async function handleRoute() {
  const revision=++navigationRevision;
  const pageLang=pagePath(location)?.lang;
  if(state.readingLanguages.includes(pageLang) && !manifest(pageLang)) {
    await ensureManifest(pageLang);
    if(revision!==navigationRevision) return;
  }
  const r=route();
  if(r.view!=="reader") { await showHome(null,r); return; }
  const uiLang=r.uiLang || r.langs[0];
  if(!UI_LANGS.includes(uiLang) || !state.readingLanguages.includes(uiLang) ||
    r.langs.some(lang=>!state.readingLanguages.includes(lang))) {
    await showHome(); return;
  }
  // Accept legacy ?ui= links while enforcing one shared interface/base language.
  const cols=[uiLang,...r.langs.slice(1).filter(lang=>lang!==uiLang)].slice(0,MAX_READING_LANGUAGES);
  await showReader(r.book,r.chapter,cols,uiLang,revision,r.verse,r.verseEnd);
}
async function init() {
  state.theme=preferredTheme(); applyTheme();
  state.scriptureFontSize=preferredScriptureFontSize(); applyScriptureFontSize();
  await loadLanguageIndex();
  renderLanguageControls();
  const pageLang=pagePath(location)?.lang;
  const preferred=UI_LANGS.includes(pageLang) ? pageLang : preferredLanguage();
  const initialUiLang=state.readingLanguages.includes(preferred) ? preferred
    : UI_LANGS.find(lang=>state.readingLanguages.includes(lang));
  state.readLangs=[initialUiLang];
  await Promise.all([ensureManifest(initialUiLang),ensureLocale(initialUiLang)]);
  await setUiLanguage(initialUiLang);
  // A chapter page already shows its text: keep the place where reading began.
  const initial=route();
  if(initial.view==="reader" && els.reader.querySelector(".scripture-column")) {
    renderedRoute={view:"reader",book:initial.book,chapter:initial.chapter,prerendered:true};
  }
  if(SITE) document.addEventListener("click",event=>{
    const link=event.target.closest("a[href]");
    if(!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if(link.matches("#home-link, #error-view a")) { event.preventDefault(); visit(ROOT.href+"#home"); return; }
    const url=new URL(link.href);
    if(!url.hash.startsWith("#read/") && !pagePath(url)) return;
    event.preventDefault(); visit(url.href);
  });
  els.skip.addEventListener("click",event=>{
    event.preventDefault();
    els.main.focus({preventScroll:true});
    els.main.scrollIntoView({block:"start",behavior:"instant"});
  });
  els.language.addEventListener("change",async()=>{
    const lang=els.language.value;
    if(!state.readingLanguages.includes(lang)) return;
    const r=route();
    if(r.view==="reader") {
      // Switch the base; keep explicitly chosen secondary translations only.
      const cols=[lang,...state.readLangs.slice(1).filter(extra=>extra!==lang)];
      navigateTo(r.book,r.chapter,cols,lang);
    } else {
      const revision=++navigationRevision;
      const position=captureReadingPosition(els.home);
      await setUiLanguage(lang);
      if(revision!==navigationRevision) return;
      state.readLangs=[lang];
      writePreference("ak-bible-reading-language",lang);
      const page=r.lang ? { lang, book:openIndexBook } : {};
      if(page.lang) history.replaceState(history.state,"",ROOT.href+`${lang}/${page.book ? `${bookByCode(page.book,lang).slug}/` : ""}`);
      await showHome(position,page);
    }
  });
  els.theme.addEventListener("click",()=>{state.theme=state.theme==="classic"?"classic-dark":"classic";applyTheme();});
  els.fontSlider.addEventListener("input",()=>{
    state.scriptureFontSize=fontSizeFromSlider(els.fontSlider.value);
    applyScriptureFontSize();
  });
  els.book.addEventListener("change",()=>navigateTo(els.book.value,1));
  els.chapter.addEventListener("change",()=>navigateTo(els.book.value,Number(els.chapter.value)));
  els.parallel.addEventListener("change",event=>{
    if(event.target?.name!=="parallel-language") return;
    const r=route(), langs=selectedParallelLanguages();
    if(r.view==="reader") navigateTo(r.book,r.chapter,langs);
    else {
      const last=readLastLocation(state.uiLang,manifest(state.uiLang).books) || DEFAULT_LOCATION;
      navigateTo(last.book,last.chapter,langs);
    }
  });
  els.parallelSingle.addEventListener("click",()=>{
    const r=route(), base=state.uiLang;
    els.parallel.open=false;
    if(r.view==="reader") navigateTo(r.book,r.chapter,[base]);
    else { state.readLangs=[base]; setParallelChecks(state.readLangs); }
  });
  els.searchToggle.addEventListener("click",()=>setSearchOpen(els.search.hidden));
  els.search.addEventListener("submit",event=>{ event.preventDefault(); submitReference().catch(searchFailed); });
  els.reader.addEventListener("click",event=>{
    const number=event.target.closest(".verse-number");
    if(!number || String(getSelection())) return;
    const verse=Number.parseInt(number.dataset.verse,10);
    selectVerse(verse===route().verse && !els.verseActions.hidden ? null : verse);
  });
  bindFootnotes(els.reader);
  els.clearVerse.addEventListener("click",()=>{ selectVerse(null); els.reader.classList.add("quiet-focus"); els.reader.focus({preventScroll:true}); });
  els.copyVerse.addEventListener("click",async()=>{
    try { await navigator.clipboard.writeText(location.href); els.copyVerse.textContent=t("linkCopied"); }
    catch { els.copyVerse.textContent=t("copyFailed"); }
  });
  bindSwipe();
  els.textSize.addEventListener("click",()=>{
    const open=els.readingTools.hidden;
    setTextSizeOpen(open);
    if(open) els.verseActions.hidden=true;
    if(open) els.fontSlider.focus({preventScroll:true});
  });
  els.chapterNav.addEventListener("focusin",()=>els.chapterNav.classList.remove("is-retracted"));
  addEventListener("scroll",updateChapterNav,{passive:true});
  els.reader.addEventListener("blur",()=>els.reader.classList.remove("quiet-focus"));
  document.addEventListener("keydown",event=>{
    els.reader.classList.remove("quiet-focus");
    if(event.key==="Escape" && !els.search.hidden) {
      setSearchOpen(false); els.searchToggle.focus({preventScroll:true});
    }
    if(["ArrowLeft","ArrowRight"].includes(event.key) && !els.readerView.hidden &&
      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      !event.target.closest?.("input,select,summary") && !readerScrollsSideways()) {
      (event.key==="ArrowLeft" ? els.prev : els.next).click();
    }
    if(event.key==="Escape" && !els.readingTools.hidden) {
      setTextSizeOpen(false); els.textSize.focus({preventScroll:true});
    }
    if(event.key==="Escape" && openIndexBook && event.target.closest?.("#index-chapters")) {
      const btn=document.querySelector(`.book-link[data-book="${openIndexBook}"]`);
      toggleBookChapters(null); btn.focus();
    }
    if(event.key==="Escape" && els.parallel.open) {
      els.parallel.open=false;
      els.parallel.querySelector("summary").focus({preventScroll:true});
    }
  });
  document.addEventListener("click",event=>{
    if(!els.parallel.contains(event.target)) els.parallel.open=false;
    if(!els.search.contains(event.target) && !els.searchToggle.contains(event.target)) setSearchOpen(false);
    if(!els.readingTools.contains(event.target) && !els.textSize.contains(event.target)) setTextSizeOpen(false);
  });
  addEventListener(SITE ? "popstate" : "hashchange",handleRoute);
  await handleRoute();
}
init().catch(err=>{console.error(err);setVisible("error");});
