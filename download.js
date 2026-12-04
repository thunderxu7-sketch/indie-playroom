"use strict";
const query=new URLSearchParams(location.search);
const en=query.get("lang")==="en";
const byId=id=>document.getElementById(id);
const say=(zh,english)=>en?english:zh;
document.documentElement.lang=en?"en":"zh-CN";
byId("title").textContent=say("下载安装包","Download your build");
byId("back").textContent=say("返回试玩放映室","Back to the playroom");
byId("retry").textContent=say("重试下载","Try again");
async function getBlock(id) {
  const res=await fetch("files/"+id+".part");
  if(!res.ok)throw Error("HTTP "+res.status);
  const data=new Uint8Array(await res.arrayBuffer());
  if(data.length<4 || new DataView(data.buffer).getUint32(0)!==0x49505231)throw Error("Invalid build block");
  return data.subarray(4);
}
async function restoreBlock(spec) {
  if(typeof spec==="string")return getBlock(spec);
  const [base, patch]=await Promise.all([getBlock(spec.base),getBlock(spec.patch)]);
  const output=new Uint8Array(spec.length);
  const fields=new DataView(patch.buffer,patch.byteOffset,patch.byteLength);
  let input=0, next=0;
  while(input<patch.length) {
    const op=fields.getUint8(input++);
    const count=fields.getUint32(input,true);
    input+=4;
    if(!count || count>output.length-next)throw Error("Invalid patch length");
    if(op===0) {
      if(count>patch.length-input)throw Error("Invalid inline data");
      output.set(patch.subarray(input,input+count),next);
      input+=count;
    }else if(op===1) {
      const bitStart=fields.getUint32(input,true);
      input+=4;
      const start=Math.floor(bitStart/8), shift=bitStart%8;
      if(start+count>base.length)throw Error("Invalid reference range");
      if(!shift)output.set(base.subarray(start,start+count),next);
      else for(let i=0;i<count;i++)output[next+i]=(base[start+i]>>>shift)|((base[start+i+1]||0)<<(8-shift));
    }else throw Error("Invalid block type");
    next+=count;
  }
  if(next!==output.length)throw Error("Incomplete build");
  return output;
}
async function prepare(){
  byId("retry").hidden=true;
  try{
    const response=await fetch("downloads.json");if(!response.ok)throw Error(response.status);
    const all=await response.json();
    const obj=all[query.get("game")]?.[query.get("platform")];
    if(!obj || !Array.isArray(obj.chunks))throw Error(say("未知版本","Unknown build"));
    byId("filename").textContent=obj.name+" · "+(obj.size/1e6).toFixed(1)+" MB";
    byId("status").textContent=say("正在读取并校验原始安装包…","Preparing and verifying the original build…");
    byId("progress").max=obj.size;byId("progress").value=0;
    const buffers=new Array(obj.chunks.length);
    let next=0;
    async function read(){
      while(next<buffers.length){
        const index=next++;
        buffers[index]=await restoreBlock(obj.chunks[index]);
        byId("progress").value+=buffers[index].byteLength;
      }
    }
    await Promise.all([read(),read(),read(),read()]);
    const blob=new Blob(buffers,{type:obj.name.endsWith(".apk")?"application/vnd.android.package-archive":"application/zip"});
    if(blob.size!==obj.size)throw Error(say("文件大小不符","Size mismatch"));
    if(!globalThis.crypto?.subtle)throw Error(say("请以 HTTPS 或 localhost 打开以校验文件","Open over HTTPS or localhost to verify the file"));
    const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()));
    const hex=Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("");
    if(hex!==obj.sha256)throw Error(say("SHA-256 校验失败","SHA-256 mismatch"));
    const save=byId("save");
    save.download=obj.name;save.href=URL.createObjectURL(blob);
    save.textContent=say("保存文件","Save file");save.hidden=false;
    byId("status").textContent=say("SHA-256 校验通过，可以保存。","Verified against the original SHA-256. Ready to save.");
  }catch(err){byId("status").textContent=say("下载失败。","Download failed. ")+err.message;byId("retry").hidden=false;}
}
byId("retry").addEventListener("click",prepare);prepare();
