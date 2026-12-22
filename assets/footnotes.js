// Reader footnotes: a numbered mark after the words in the verse and a list below the
// chapter. Numbers are drawn by CSS so that Scripture text, copies and excerpts stay clean.
function markWords(verse, words, mark) {
  const walker=document.createTreeWalker(verse,NodeFilter.SHOW_TEXT,{
    acceptNode:node=>node.parentElement.closest(".verse-number") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  });
  const nodes=[]; while(walker.nextNode()) nodes.push(walker.currentNode);
  let end=nodes.map(node=>node.data).join("").indexOf(words);
  if(end<0) return false;
  end+=words.length;
  for(const node of nodes) {
    if(end<=node.length) { node.splitText(end); node.after(mark); return true; }
    end-=node.length;
  }
  return false;
}
function control(className, label, number) {
  const button=document.createElement("button"); button.type="button"; button.className=className;
  button.dataset.note=String(number); button.setAttribute("aria-label",label); return button;
}

// Same text as footnote_list() in tools/chapter_pages.py.
function footnoteText(note, older) {
  return [note.older && note.older!==note.on ? `${older}: “${note.older}”.` : "",note.text].filter(Boolean).map(part=>` ${part}`).join("");
}

// labels: { title, note(n), back(verse) } in the interface language; older in the edition's.
export function addFootnotes(body, footer, footnotes, lang, labels) {
  const list=document.createElement("ol"); list.className="footnote-list";
  let number=0;
  for(const [verse,note] of Object.entries(footnotes || {})) {
    const block=body.querySelector(`[id="${lang}-v-${verse}"]`)?.parentElement;
    const mark=control("footnote-mark",labels.note(number+1),number+1);
    if(!block || !markWords(block,note.on,mark)) throw new Error(`Footnote words not found: ${lang} ${verse}`);
    number+=1;
    const item=document.createElement("li"); item.dataset.note=String(number); item.tabIndex=-1;
    const back=control("footnote-back",labels.back(verse),number); back.textContent=verse;
    const words=document.createElement("strong"); words.textContent=note.on;
    item.append(back,words,document.createTextNode(footnoteText(note,labels.older))); list.append(item);
  }
  if(!number) return;
  const section=document.createElement("section"); section.className="footnotes"; section.setAttribute("aria-label",labels.title);
  section.append(list); footer.prepend(section);
}

export function bindFootnotes(container) {
  container.addEventListener("click",event=>{
    const from=event.target.closest(".footnote-mark, .footnote-back"); if(!from) return;
    const selector=from.matches(".footnote-mark") ? ".footnote-list li" : ".footnote-mark";
    const target=from.closest(".scripture-column").querySelector(`${selector}[data-note="${from.dataset.note}"]`);
    target.focus({preventScroll:true}); target.scrollIntoView({block:"center",behavior:"instant"});
  });
}
