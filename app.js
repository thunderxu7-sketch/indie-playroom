"use strict";
const $ = id => document.getElementById(id);
const text = {
  title:["试玩放映室","Indie Playroom"], intro:["八款独立游戏，点开就玩。也可以下载到 Android 或 Mac，慢慢探索。","Eight independent games to play in your browser. Prefer a longer session? Take the Android or Mac edition with you."],
  notes:["试玩反馈","Playtest notes"], feedbackIntro:["记下让你想再玩一次的瞬间，或卡住的那一步。复制成 Markdown 后，就可以分享给开发者。","Tell the developers what made you want another run, or exactly where you got stuck. Copy your notes as Markdown to share them."],
  game:["游戏","Game"], platform:["试玩平台","Platform"], device:["设备及浏览器","Device and browser"], scene:["玩到哪里","Scene or milestone"], detail:["你的体验或问题","What happened?"], copy:["复制 Markdown 反馈","Copy Markdown notes"], copied:["已复制","Copied"], fallback:["请选中下方文本复制。","Select the text below to copy."],storage:["试玩进度保存在当前设备的浏览器中。请从同一网址继续。","Return to the same address in the same browser to continue your save."],
  play:["浏览器即玩","Play in browser"], preview:["高光预览","Preview"], stop:["停止预览","Stop preview"], duration:["约 {n} 分钟","~{n} min"],version:["版本","Version"]
};
let language=0, games=[];
try {language=localStorage.getItem("playroom-language")==="en"?1:0;} catch {}
const tr=k=>text[k][language];
function el(tag,cls,content) {
  const node=document.createElement(tag);
  if(cls) node.className=cls;
  if(content) node.textContent=content;
  return node;
}
function link(label,url,cls) {
  const n=el("a",cls,label); n.href=url; return n;
}
function img(src,alt) {
  const node=el("img"); node.src=src; node.alt=alt; node.loading="lazy"; return node;
}
function card(game) {
  const article=el("article","card"); article.dataset.id=game.id;
  const visual=el("button","visual"); visual.type="button";
  const photo=img(game.cover,game.title[language]); const tag=el("span","playmark");
  visual.append(photo,tag);
  const body=el("div","body"), meta=el("div","meta"), name=el("div","name"), picks=el("div","previews");
  meta.append(el("span",null,game.tags[language]),el("span",null,"v"+game.version+" · "+tr("duration").replace("{n}",game.minutes)));
  name.append(img(game.icon,""),el("h2",null,game.title[language]));
  let selected=0, active=false;
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  function preview(index,show) {
    selected=index; active=show;
    const url=show?game.clips[index]:game.cover;
    if(photo.getAttribute("src")!==url) photo.src=url;
    tag.textContent=show?game.clipNames[language][index]:"▷ "+tr("preview");
    visual.setAttribute("aria-label",game.title[language]+" · "+(show?tr("stop"):tr("preview")));
    visual.setAttribute("aria-pressed",String(show));
    Array.from(picks.children).forEach((n,i)=>n.setAttribute("aria-pressed",String(i===index && show)));
  }
  game.clipNames[language].forEach((title,i)=>{
    const button=el("button","chip",title);button.type="button";
    button.addEventListener("click",()=>preview(i,true));
    button.addEventListener("pointerenter",event=>{if(event.pointerType==="mouse" && !reduce.matches)preview(i,true);});
    picks.append(button);
  });
  visual.addEventListener("click",()=>preview(selected,!active));
  visual.addEventListener("pointerenter",event=>{if(event.pointerType==="mouse" && !reduce.matches)preview(selected,true);});
  article.addEventListener("pointerleave",event=>{if(event.pointerType==="mouse")preview(selected,false);});
  article.addEventListener("focusout",event=>{if(!article.contains(event.relatedTarget))preview(selected,false);});
  preview(0,false);
  const actions=el("div","actions");
  actions.append(link(tr("play"),game.web,"primary"));
  for (const [key,label] of [["android","Android APK"],["mac","macOS ZIP"]]) {
    const path="download.html?game="+game.id+"&platform="+key+"&lang="+(language?"en":"zh");
    actions.append(link(label,path));
  }
  if (game.itch) actions.append(link("itch.io ZIP",game.itch));
  body.append(meta,name,el("p","desc",game.intro[language]),picks,actions);
  article.append(visual,body);
  return article;
}
function render() {
  document.documentElement.lang=language?"en":"zh-CN"; document.title=tr("title");
  document.querySelectorAll("[data-text]").forEach(e=>e.textContent=tr(e.dataset.text));
  $("lang").textContent=language?"简体中文":"English"; $("lang").lang=language?"zh-CN":"en";
  $("cards").replaceChildren(...games.map(card)); $("cards").setAttribute("aria-busy",String(!games.length));
  const choice=$("game").value;
  $("game").replaceChildren(...games.map(g=>new Option(g.title[language]+" · "+g.version,g.id)));
  if(choice) $("game").value=choice;
  $("copied").textContent=""; $("result").hidden=true;
}
$("lang").addEventListener("click",()=>{
  language=1-language;
  try{localStorage.setItem("playroom-language",language?"en":"zh");}catch{}
  render();
});
$("note").addEventListener("submit",async event=>{
  event.preventDefault();
  const g=games.find(item=>item.id===$("game").value); if(!g)return;
  const message=$("detail").value.trim();
  if(!message){$("detail").focus();return;}
  const report=["## "+tr("notes")+" — "+g.title[language],"","- "+tr("version")+" · "+g.version,"- "+tr("platform")+" · "+$("platform").value,"- "+tr("device")+" · "+($("device").value.trim()||"—"),"- "+tr("scene")+" · "+($("scene").value.trim()||"—"),"","### "+tr("detail"),message].join("\n");
  const result=$("result"); result.value=report; result.hidden=false;
  try{await navigator.clipboard.writeText(report);$("copied").textContent=tr("copied");}
  catch{result.focus();result.select();let ok=false;try{ok=document.execCommand("copy");}catch{} $("copied").textContent=tr(ok?"copied":"fallback");}
});
render();
fetch("games.json").then(r=>{if(!r.ok) throw Error(r.status);return r.json();}).then(data=>{games=data;render();}).catch(()=>{$("loadError").textContent="无法载入游戏目录，请刷新。 / Could not load the game catalogue. Please reload."});
