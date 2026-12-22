// Parse typed Bible references. Pure functions: book names come from the manifests.
const ALIASES = {
  pt: { GEN:"gn", EXO:"ex", LEV:"lv", NUM:"nm", DEU:"dt", JOS:"js", JDG:"jz", RUT:"rt", "1SA":"1 sm", "2SA":"2 sm", "1KI":"1 rs", "2KI":"2 rs", "1CH":"1 cr", "2CH":"2 cr", EZR:"ed", NEH:"ne", EST:"et", PSA:"sl,salmo", PRO:"pv", ECC:"ec", SNG:"ct,cântico dos cânticos,cânticos", ISA:"is", JER:"jr", LAM:"lm", EZK:"ez", DAN:"dn", HOS:"os", JOL:"jl", AMO:"am", OBA:"ob", JON:"jn", MIC:"mq", NAM:"na", HAB:"hc", ZEP:"sf", HAG:"ag", ZEC:"zc", MAL:"ml", MAT:"mt", MRK:"mc", LUK:"lc", JHN:"jo", ACT:"at,atos dos apóstolos", ROM:"rm", "1CO":"1 co", "2CO":"2 co", GAL:"gl", EPH:"ef", PHP:"fp", COL:"cl", "1TH":"1 ts", "2TH":"2 ts", "1TI":"1 tm", "2TI":"2 tm", TIT:"tt", PHM:"fm", HEB:"hb", JAS:"tg", "1PE":"1 pe", "2PE":"2 pe", "1JN":"1 jo", "2JN":"2 jo", "3JN":"3 jo", JUD:"jd", REV:"ap" },
  es: { GEN:"gn", EXO:"ex", LEV:"lv", NUM:"nm", DEU:"dt", JOS:"jos", JDG:"jue", RUT:"rt", "1SA":"1 s", "2SA":"2 s", "1KI":"1 r", "2KI":"2 r", "1CH":"1 cr", "2CH":"2 cr", EZR:"esd", NEH:"neh", EST:"est", JOB:"jb", PSA:"sal,salmo", PRO:"pr", ECC:"ec", SNG:"cnt,cantar de los cantares", ISA:"is", JER:"jer", LAM:"lm", EZK:"ez", DAN:"dn", HOS:"os", JOL:"jl", AMO:"am", OBA:"abd", JON:"jon", MIC:"miq", NAM:"nah", HAB:"hab", ZEP:"sof", HAG:"hag", ZEC:"zac", MAL:"mal", MAT:"mt", MRK:"mr,mc", LUK:"lc", JHN:"jn", ACT:"hch", ROM:"ro", "1CO":"1 co", "2CO":"2 co", GAL:"gá", EPH:"ef", PHP:"fil", COL:"col", "1TH":"1 ts", "2TH":"2 ts", "1TI":"1 ti", "2TI":"2 ti", TIT:"tit", PHM:"flm", HEB:"he", JAS:"stg", "1PE":"1 p", "2PE":"2 p", "1JN":"1 jn", "2JN":"2 jn", "3JN":"3 jn", JUD:"jud", REV:"ap" },
  en: { GEN:"gn", EXO:"ex", LEV:"lv", NUM:"nm", DEU:"dt", JDG:"jdg", RUT:"rth", "1SA":"1 sm", "2SA":"2 sm", "1KI":"1 kgs", "2KI":"2 kgs", "1CH":"1 chr", "2CH":"2 chr", PSA:"ps,psalm", PRO:"prv,pr", ECC:"ec,qoheleth", SNG:"song,sos,song of solomon", ISA:"is", EZK:"ezek", DAN:"dn", JON:"jnh", MAT:"mt", MRK:"mk", LUK:"lk", JHN:"jn", ACT:"ac", ROM:"rm", PHP:"phil", "1TH":"1 thess", "2TH":"2 thess", "1TI":"1 tm", "2TI":"2 tm", PHM:"phlm", JAS:"jas", "1PE":"1 pt", "2PE":"2 pt", "1JN":"1 jn", "2JN":"2 jn", "3JN":"3 jn", REV:"rv,revelations" }
};
const REFERENCE = /^((?:[1-3]\s*[ºª°]?\s*)?\p{L}[\p{L}\s.]*?)[\s.]*(?:(\d{1,3})(?:[\s:.,v]+(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?)?)?$/iu;

function tidy(text) {
  return String(text ?? "").normalize("NFC").toLowerCase().replace(/[.ºª°]/g," ")
    .replace(/^(iii|ii|i)\s+/,(_,roman)=>`${roman.length} `)
    .replace(/^([1-3])\s*(?=\p{L})/u,"$1 ").replace(/\s+/g," ").trim();
}
function plain(text) { return tidy(text).normalize("NFD").replace(/\p{M}/gu,""); }

// `books` maps each language to its manifest book list; `languages` sets priority.
function findBooks(query,books,languages) {
  const exact=tidy(query), loose=plain(query);
  const aliases=(lang,code)=>(ALIASES[lang]?.[code] || "").split(",").filter(Boolean);
  const tests=[
    book=>tidy(book.name)===exact,
    (book,lang)=>aliases(lang,book.code).includes(exact),
    book=>plain(book.name)===loose,
    (book,lang)=>aliases(lang,book.code).some(alias=>plain(alias)===loose),
    book=>book.code.toLowerCase()===loose.replace(" ","")
  ];
  for(const test of tests) for(const lang of languages) {
    const found=books[lang].find(book=>test(book,lang));
    if(found) return [found.code];
  }
  if(loose.length<2) return [];
  for(const lang of languages) {
    // "Coríntios" without its number offers both letters.
    const found=books[lang].filter(book=>{
      const name=plain(book.name);
      return name.startsWith(loose) || name.replace(/^[1-3] /,"").startsWith(loose);
    });
    if(found.length) return found.map(book=>book.code);
  }
  return [];
}

export function parseReference(text,books,languages) {
  const match=String(text ?? "").normalize("NFC").trim().match(REFERENCE);
  if(!match) return { codes: [] };
  const codes=findBooks(match[1],books,languages);
  const [chapter,verse,end]=match.slice(2).map(value=>value===undefined ? null : Number(value));
  return { codes, chapter, verse, end };
}

// One-chapter books accept "Jude 5" for verse 5.
export function locateReference(reference,book) {
  let { chapter, verse, end }=reference;
  if(book.chapters===1 && chapter>1 && verse===null) { verse=chapter; chapter=1; }
  return { book: book.code, chapter: chapter ?? 1, verse, end: end>verse ? end : null };
}
