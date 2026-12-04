/* Run against the extracted site on a local HTTP server, including subpath mounts. */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const {createHash} = require("node:crypto");
const assert = require("node:assert/strict");
const [mode, base, directory] = process.argv.slice(2);
const url = route => new URL(route, base).href;
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
const sha = buf => createHash("sha256").update(buf).digest("hex");
const output = (name,data) => fs.writeFile(path.join(directory,name),JSON.stringify(data,null,2)+"\n");

function track(page) {
  const errors=[], logs=[];
  page.on("pageerror",err=>errors.push(String(err)));
  page.on("console",msg=>{
    if(msg.type()==="error" || /SCRIPT ERROR:|^ERROR:/.test(msg.text())) errors.push(msg.text());
    if(/single-threaded|WebGL 2/.test(msg.text())) logs.push(msg.text());
  });
  page.on("response",r=>{if(r.status()>=400)errors.push(r.status()+" "+r.url());});
  page.on("requestfailed",r=>errors.push(r.url()+" "+r.failure().errorText));
  return {errors,logs};
}

async function snapshot(page) {
  return page.evaluate(async()=>{
    const state={};
    const req = r => new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);});
    for(const {name} of await indexedDB.databases()) {
      const db=await req(indexedDB.open(name));
      try {
        const table=db.transaction("FILE_DATA").objectStore("FILE_DATA");
        const [keys,values]=await Promise.all([req(table.getAllKeys()),req(table.getAll())]);
        const rows={};
        for(let i=0;i<keys.length;i++) {
          const bytes=values[i].contents;
          if(bytes) {
            const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
            rows[keys[i]]={bytes:bytes.length,sha256:Array.from(hash,n=>n.toString(16).padStart(2,"0")).join("")};
          }
        }
        state[name]=rows;
      } finally {db.close();}
    }
    return state;
  });
}

async function isolate(browser,catalog) {
  const context=await browser.newContext({viewport:{width:960,height:540},locale:"zh-CN"});
  const audit=await context.newPage();
  await audit.goto(url("downloads.json"));
  const log=[];
  let previous=await snapshot(audit);
  assert.equal(Object.keys(previous).length,0);
  for(const game of catalog) {
    const page=await context.newPage(), monitor=track(page);
    await page.goto(url("play/"+game.id+"/index.html"));
    await page.waitForFunction(()=>{
      const status=document.querySelector("#loading, #status");
      return document.querySelector("canvas") && (!status || status.hidden);
    },null,{timeout:100000});
    await page.waitForTimeout(600);
    const clicks={
      "01":[[192,365],[155,321],[881,39]], "02":[[200,337],[895,40]], "03":[[112,477],[198,475]],
      "04":[[235,335]], "05":[[203,438]], "06":[[186,403],[480,366]],
      "07":[[266,386],[490,205],[445,273],[481,425],[169,394],[316,221]], "08":[[181,285]]
    };
    for(const [x,y] of clicks[game.id]) {await page.mouse.click(x,y,{delay:80});await sleep(game.id==="07"?700:350);}
    await page.keyboard.press("Space"); await sleep(300);
    await page.keyboard.press("Escape");
    if(game.id==="03") {
      await sleep(450);
      await page.mouse.click(438,253,{delay:120});
    }
    if(game.id==="02") {
      await sleep(350);await page.mouse.click(478,227);await sleep(350);
      await page.mouse.click(477,426);await sleep(350);await page.mouse.click(894,40);await sleep(500);
    }
    await page.screenshot({path:path.join(directory,"launch-"+game.id+".jpg"),type:"jpeg",quality:75});
    let seen, changed;
    const deadline=Date.now()+25000;
    do {
      seen=await snapshot(audit);
      changed=seen[game.mount];
      if(changed && Object.keys(changed).length)break;
      await sleep(300);
    } while(Date.now()<deadline);
    const childScripts=await page.evaluate(()=>Array.from(document.scripts,s=>s.src).filter(Boolean));
    const runtime=await page.evaluate(()=>({isolated:crossOriginIsolated,shared:typeof SharedArrayBuffer,canvas:[document.querySelector("canvas").width,document.querySelector("canvas").height]}));
    console.log(game.id,game.mount,JSON.stringify(seen[game.mount]),JSON.stringify(monitor));
    assert(changed && Object.keys(changed).length,game.id+" saved no ordinary files");
    assert(Object.keys(changed).every(key=>key.startsWith(game.mount+"/")),game.id+" wrote outside mount");
    assert(childScripts.includes(url("play/"+game.id+"/index.js")));
    assert(!runtime.isolated && runtime.shared==="undefined");
    assert(monitor.logs.some(x=>x.includes("single-threaded")));
    assert(monitor.logs.some(x=>x.includes("WebGL 2")));
    assert.deepEqual(monitor.errors,[]);
    await page.close();await sleep(180);
    const closed=await snapshot(audit);
    assert.deepEqual(Object.keys(closed).sort(),[...Object.keys(previous),game.mount].sort());
    for(const [name,files] of Object.entries(previous))assert.deepEqual(closed[name],files,"Neighbour data changed: "+name);
    log.push({id:game.id,mount:game.mount,neighboursCompared:Object.keys(previous),ownFiles:closed[game.mount],childScripts,runtime,...monitor});
    previous=closed;
    await output("isolation.json",{origin:new URL(base).origin,games:log});
  }
  assert.equal(log.length,8);assert.equal(Object.keys(previous).length,8);
  const reconfirmed=[];
  for(const game of [...catalog].reverse()) {
    const page=await context.newPage(),monitor=track(page);
    await page.goto(url("play/"+game.id+"/index.html"));
    await page.waitForFunction(()=>{const panel=document.querySelector("#loading,#status");return document.querySelector("canvas") && (!panel || panel.hidden);},null,{timeout:100000});
    await page.waitForTimeout(350);
    assert.deepEqual(monitor.errors,[]);
    assert(monitor.logs.some(x=>x.includes("single-threaded")));
    await page.close();await sleep(200);
    const now=await snapshot(audit);
    assert.deepEqual(Object.keys(now).sort(),Object.keys(previous).sort());
    for(const name of Object.keys(previous))if(name!==game.mount)assert.deepEqual(now[name],previous[name],"Neighbour files changed after reopening "+game.id);
    for(const key of Object.keys(previous[game.mount]))assert(Object.hasOwn(now[game.mount],key),"Lost saved file "+key);
    reconfirmed.push({id:game.id,mount:game.mount,neighboursCompared:7,ownFileKeys:Object.keys(now[game.mount]),errors:monitor.errors});
    console.log("reopened",game.id,"seven neighbours unchanged");
    previous=now;
    await output("isolation.json",{origin:new URL(base).origin,browser:browser.version(),games:log,reopened:reconfirmed});
  }
  await context.close();
}

async function galleries(browser,catalog) {
  const context=await browser.newContext({viewport:{width:1440,height:950},permissions:["clipboard-read","clipboard-write"]});
  const page=await context.newPage(), monitor=track(page);
  await page.goto(url("index.html"));await page.locator("article.card").nth(7).waitFor();
  const checks=[];
  for(const [index,lang] of [[0,"zh-CN"],[1,"en"]]) {
    if(index)await page.locator("#lang").click();
    assert.equal(await page.locator("html").getAttribute("lang"),lang);
    for(const g of catalog) {
      const card=page.locator('article[data-id="'+g.id+'"]');
      for(let i=0;i<3;i++) {
        const chip=card.locator(".chip").nth(i);
        assert.equal(await chip.innerText(),g.clipNames[index][i]);
        await chip.hover();
        const img=card.locator(".visual img");
        await page.waitForFunction(src=>Array.from(document.querySelectorAll(".visual img")).some(n=>n.getAttribute("src")===src && n.complete && n.naturalWidth>0),g.clips[i]);
        assert.equal(await img.getAttribute("src"),g.clips[i]);
        assert.equal(await card.locator(".playmark").innerText(),g.clipNames[index][i]);
        checks.push({id:g.id,lang,label:g.clipNames[index][i],clip:g.clips[i]});
      }
    }
    await page.locator("#game").selectOption("02");await page.locator("#scene").fill("Harbour");
    await page.locator("#device").fill("Chromium desktop");await page.locator("#detail").fill("The fishing preview opened.");
    await page.locator("#note button[type=submit]").click();
    const copied=await page.evaluate(()=>navigator.clipboard.readText());
    assert.equal(copied,await page.locator("#result").inputValue());
    assert(copied.includes(catalog.find(game=>game.id==="02").version) && copied.includes("Harbour") && copied.includes("The fishing preview opened."));
    assert.equal(await page.locator("#copied").innerText(),index?"Copied":"已复制");
  }
  const sizes=[];
  for(const [width,height] of [[1440,950],[1024,768],[390,844]]) {
    await page.setViewportSize({width,height});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    sizes.push([width,height]);
  }
  const embed=await context.newPage(), embedMonitor=track(embed);
  const host=http.createServer((_request,response)=>{
    response.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
    response.end('<link rel="icon" href="data:,"><iframe sandbox="allow-scripts allow-same-origin allow-downloads allow-forms" allow="autoplay; fullscreen" src="'+url("index.html")+'" width="960" height="540"></iframe>');
  });
  await new Promise(resolve=>host.listen(0,"127.0.0.1",resolve));
  host.unref();
  const wrapper=new URL("http://127.0.0.1:"+host.address().port+"/");
  await embed.goto(wrapper.href);
  const frame=embed.frameLocator("iframe");
  await frame.locator('article[data-id="05"] .primary').click();
  const child=embed.frames().find(x=>x.parentFrame());
  await child.waitForURL(url("play/05/index.html"));
  await child.waitForFunction(()=>document.querySelector("canvas") && !document.querySelector("#status"),null,{timeout:100000});
  assert.deepEqual(embedMonitor.errors,[]);
  host.close();
  assert.deepEqual(monitor.errors,[]);
  await output("gallery.json",{checks,sizes,copied:["zh-CN","en"],crossOriginIframe:{topOrigin:wrapper.origin,childOrigin:new URL(base).origin,played:"05",logs:embedMonitor.logs},errors:monitor.errors});
  await context.close();
}

async function downloads(browser,catalog) {
  const context=await browser.newContext({acceptDownloads:true}), p=await context.newPage(), monitor=track(p);
  const expected=await (await p.request.get(url("downloads.json"))).json();
  const publicGames=await (await p.request.get(url("games.json"))).json();
  const versions=new Map(publicGames.map(game=>[game.id,game.version]));
  const captured=[];
  for(const g of catalog) for(const platform of ["android","mac"]) {
    const spec=expected[g.id][platform];
    const local=path.resolve(__dirname,"..",g.repo,"build",versions.get(g.id),spec.name);
    const original=await fs.readFile(local);
    await p.goto(url("download.html?game="+g.id+"&platform="+platform));
    await p.locator("#save").waitFor({timeout:90000});
    const event=p.waitForEvent("download");
    await p.locator("#save").click();const download=await event;
    assert.equal(download.suggestedFilename(),spec.name);assert.equal(await download.failure(),null);
    const bytes=await fs.readFile(await download.path());
    assert.equal(bytes.length,original.length);assert.equal(sha(bytes),sha(original));assert.equal(sha(bytes),spec.sha256);
    captured.push({id:g.id,platform,name:spec.name,bytes:bytes.length,sha256:spec.sha256});
    console.log("download",g.id,platform,bytes.length);await download.delete();
    await output("downloads.json",{downloads:captured,errors:monitor.errors});
  }
  assert.equal(captured.length,16); assert.deepEqual(monitor.errors,[]);await context.close();
}

(async()=>{
  if(!["gallery","downloads","isolation"].includes(mode) || !base?.endsWith("/") || !directory)throw Error("verify.cjs gallery|downloads|isolation BASE_URL/ OUT_DIR");
  await fs.mkdir(directory,{recursive:true});
  const source=JSON.parse(await fs.readFile(path.join(__dirname,"catalog.json"),"utf8"));
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"chrome",headless:true,args:["--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
  try {
    if(mode==="gallery") {
      const response=await fetch(url("games.json"));assert(response.ok);
      await galleries(browser,await response.json());
    } else if(mode==="downloads") await downloads(browser,source);
    else await isolate(browser,source);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
