(() => {
"use strict";
if (window.WordBot && window.WordBot.destroy) window.WordBot.destroy();

const VERSION="6.0", OPENING="salet", P3=[1,3,9,27,81];
const URLS={
 guesses:"https://gist.githubusercontent.com/dracos/dd0668f281e685bad51479e5acaadb93/raw/valid-wordle-words.txt",
 answers:"https://gist.githubusercontent.com/cfreshman/a03ef2cba789d8cf00c08f767e0fad7b/raw/wordle-answers-alphabetical.txt"
};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const raf=()=>new Promise(r=>requestAnimationFrame(r));
let destroyed=false,busy=false,hardMode=false,typingMode="raf",history=[],candidates=[],rankings=[],worker=null,observer=null,scanTimer=0,boardSignature="",searchId=0;
let dictionary=[],answers=[],byWord=new Map(),answerSet=new Set();
let hud=null,style=null;

function $(id){return hud.querySelector("#wb6-"+id);}
function status(s){if(!destroyed&&hud) $("status").textContent=s;}
function next(w){if(!destroyed&&hud) $("next").textContent=(w||"—").toUpperCase();}
function record(word){
 const chars=new Uint8Array(5);let mask=0;
 for(let i=0;i<5;i++){chars[i]=word.charCodeAt(i)-97;mask|=1<<chars[i];}
 return {word,chars,mask,answer:answerSet.has(word)};
}
function scoreCode(g,a){
 const counts=new Uint8Array(26);let code=0;
 for(let i=0;i<5;i++){if(g.chars[i]===a.chars[i])code+=2*P3[i];else counts[a.chars[i]]++;}
 for(let i=0;i<5;i++){if(g.chars[i]===a.chars[i])continue;const c=g.chars[i];if(counts[c]){code+=P3[i];counts[c]--;}}
 return code;
}
function decode(code){let s="";for(let i=0;i<5;i++){const d=code%3;code=Math.floor(code/3);s+=d===2?"G":d===1?"Y":"B";}return s;}
function encode(s){let n=0;for(let i=0;i<5;i++)n+=(s[i]==="G"?2:s[i]==="Y"?1:0)*P3[i];return n;}
function refreshCandidates(){candidates=answers.filter(a=>history.every(row=>{const g=byWord.get(row.word);return !!g&&scoreCode(g,a)===row.code;}));return candidates.length;}

function hardAllows(g){
 const required=new Uint8Array(26);
 for(const row of history){
  const guess=byWord.get(row.word),minimum=new Uint8Array(26);
  for(let i=0;i<5;i++){
   const c=guess.chars[i],m=row.pattern[i];
   if(m==="G"&&g.chars[i]!==c)return false;
   if(m==="Y"&&g.chars[i]===c)return false;
   if(m!=="B")minimum[c]++;
  }
  for(let c=0;c<26;c++)required[c]=Math.max(required[c],minimum[c]);
 }
 const counts=new Uint8Array(26);for(const c of g.chars)counts[c]++;
 for(let c=0;c<26;c++)if(counts[c]<required[c])return false;
 return true;
}

function workerMain(){
 const P=[1,3,9,27,81];
 function sc(g,a){
  const ct=new Uint8Array(26);let n=0;
  for(let i=0;i<5;i++){if(g[i]===a[i])n+=2*P[i];else ct[a[i]]++;}
  for(let i=0;i<5;i++)if(g[i]!==a[i]&&ct[g[i]]){n+=P[i];ct[g[i]]--;}
  return n;
 }
 self.onmessage=e=>{
  const d=e.data,total=d.pool.length,out=[],b=new Uint16Array(243);
  for(let gi=0;gi<d.guesses.length;gi++){
   b.fill(0);let worst=0;const g=d.guesses[gi];
   for(const a of d.pool){const n=++b[sc(g,a)];if(n>worst)worst=n;}
   let entropy=0,expected=0;
   for(const n of b)if(n){const p=n/total;entropy-=p*Math.log2(p);expected+=n*n/total;}
   out.push({word:String.fromCharCode(...g.map(c=>c+97)),entropy,worst,expectedRemaining:expected,points:entropy*100-worst*.12-expected*.035+(d.flags[gi] ? 0.00001 : 0),isAnswer:!!d.flags[gi]});
  }
  out.sort((a,b)=>b.points-a.points);
  self.postMessage({id:d.id,results:out.slice(0,12)});
 };
}
function makeWorker(){
 try{const u=URL.createObjectURL(new Blob(["("+workerMain.toString()+")()"],{type:"text/javascript"}));const w=new Worker(u);w.addEventListener("message",()=>URL.revokeObjectURL(u),{once:true});w.addEventListener("error",()=>URL.revokeObjectURL(u),{once:true});return w;}
 catch(e){console.warn("Worker unavailable; using RAF-sliced search.",e);return null;}
}
function evalOne(g,pool){
 const b=new Uint16Array(243);let worst=0;
 for(const a of pool){const n=++b[scoreCode(g,a)];if(n>worst)worst=n;}
 let entropy=0,expected=0;
 for(const n of b)if(n){const p=n/pool.length;entropy-=p*Math.log2(p);expected+=n*n/pool.length;}
 return {word:g.word,entropy,worst,expectedRemaining:expected,points:entropy*100-worst*.12-expected*.035+(g.answer ? 0.00001 : 0),isAnswer:g.answer};
}
async function evalSliced(guesses,pool){
 const out=[];let i=0;
 while(i<guesses.length){
  if(destroyed)throw Error("Stopped.");
  const start=performance.now();
  while(i<guesses.length&&performance.now()-start<7)out.push(evalOne(guesses[i++],pool));
  status("Search "+i.toLocaleString()+"/"+guesses.length.toLocaleString()+" · RAF slices");
  await raf();
 }
 out.sort((a,b)=>b.points-a.points);return out.slice(0,12);
}
async function rank(){
 if(!candidates.length)throw Error("Contradiction: zero answers match the board. No fallback guesses.");
 if(candidates.length===1)return [{word:candidates[0].word,entropy:0,worst:1,expectedRemaining:1,points:Infinity,isAnswer:true}];
 const answerOnly=candidates.length<=6;
 let guesses=answerOnly?candidates.slice():dictionary.slice();
 if(hardMode)guesses=guesses.filter(hardAllows);
 const used=new Set(history.map(r=>r.word));guesses=guesses.filter(g=>!used.has(g.word));
 if(!guesses.length)throw Error("No unused legal guess remains.");
 if(worker){
  const id=++searchId;
  try{return await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{worker.removeEventListener("message",handler);reject(Error("Worker timed out"));},30000);
   function handler(e){if(e.data&&e.data.id===id){clearTimeout(timer);worker.removeEventListener("message",handler);resolve(e.data.results);}}
   worker.addEventListener("message",handler);
   worker.postMessage({id,guesses:guesses.map(g=>Array.from(g.chars)),pool:candidates.map(a=>Array.from(a.chars)),flags:guesses.map(g=>g.answer)});
  });}catch(e){console.warn(e.message);}
 }
 return evalSliced(guesses,candidates);
}
async function suggest(){
 if(!history.length)return OPENING;
 if(!candidates.length)throw Error("No answer candidates.");
 if(candidates.length===1)return candidates[0].word;
 rankings=await rank();if(!rankings.length)throw Error("No safe guess.");
 const top=rankings[0].points,near=rankings.filter(x=>top-x.points<=.015);
 return near[Math.floor(Math.random()*near.length)].word;
}
function readBoard(){
 const tiles=[...document.querySelectorAll('[data-testid="tile"]')].slice(0,30);
 if(tiles.length!==30)return null;
 const rows=[];
 for(let r=0;r<6;r++){
  const group=tiles.slice(r*5,r*5+5),word=group.map(t=>t.textContent.trim().toLowerCase()).join("");
  const pattern=group.map(t=>{const s=(t.getAttribute("data-state")||"").toLowerCase();return s==="correct"?"G":s==="present"?"Y":s==="absent"?"B":"?";}).join("");
  if(!/^[a-z]{5}$/.test(word)||pattern.includes("?"))break;
  rows.push({word,pattern,code:encode(pattern)});
 }
 return rows;
}
async function syncBoard(){
 const rows=readBoard();if(!rows)return false;
 const sig=JSON.stringify(rows);if(sig===boardSignature)return true;
 history=rows;boardSignature=sig;const count=refreshCandidates();render();
 if(rows.some(r=>r.pattern==="GGGGG")){status("Solved! 🎉");next(rows[rows.length-1].word);return true;}
 if(rows.length>=6){status("No guesses remaining.");return true;}
 if(!count){next("STOP");status("CONTRADICTION: zero answer candidates. Check tile colours/list.");return false;}
 status("Synced · "+rows.length+"/6 · "+count+" answers");
 next(await suggest());renderRanks();return true;
}
function pressKey(key){
 const aliases={ENTER:["↵","enter"],BACKSPACE:["←","backspace"]},opts=aliases[String(key).toUpperCase()]||[String(key).toLowerCase()];
 const b=[...document.querySelectorAll("button[data-key]")].find(x=>opts.includes((x.getAttribute("data-key")||"").toLowerCase()));
 if(!b)throw Error("NYT keyboard key not found: "+key);b.click();
}
async function typeWord(word,mode=typingMode){
 if(!/^[a-z]{5}$/.test(word))throw Error("Invalid guess blocked: "+word);
 if(mode==="burst"){await raf();for(const c of word)pressKey(c);await raf();pressKey("ENTER");return;}
 if(mode==="timed"){for(const c of word){pressKey(c);await sleep(65);}await sleep(100);pressKey("ENTER");return;}
 for(const c of word){await raf();pressKey(c);}await raf();pressKey("ENTER");
}
async function waitBoardChange(old,timeout=12000){
 const start=performance.now();
 while(performance.now()-start<timeout){if(destroyed)throw Error("Stopped.");const rows=readBoard();if(rows&&JSON.stringify(rows)!==old)return;await sleep(100);}
 throw Error("Board did not update; the site may have ignored synthetic clicks.");
}
async function step(){
 if(busy)return;busy=true;
 try{
  await syncBoard();if(!candidates.length||history.length>=6||history.some(r=>r.pattern==="GGGGG"))return;
  const word=await suggest();
  if(candidates.length<=6&&!candidates.some(a=>a.word===word))throw Error("Endgame safety firewall rejected "+word);
  const before=boardSignature;status("Typing "+word.toUpperCase()+" · "+typingMode);await typeWord(word);await waitBoardChange(before);boardSignature="";await syncBoard();
 }catch(e){status("Step stopped: "+e.message);console.error(e);}finally{busy=false;}
}
async function autoSolve(){
 if(busy)return;busy=true;
 try{
  await syncBoard();
  while(!destroyed&&candidates.length&&history.length<6&&!history.some(r=>r.pattern==="GGGGG")){
   const word=await suggest();if(candidates.length<=6&&!candidates.some(a=>a.word===word))throw Error("Endgame firewall blocked "+word);
   const before=boardSignature;status("Auto-solving · "+word.toUpperCase());await typeWord(word);await waitBoardChange(before);boardSignature="";await syncBoard();
  }
 }catch(e){status("Auto-solve stopped: "+e.message);console.error(e);}finally{busy=false;}
}
async function benchmark(options={}){
 if(busy)throw Error("Finish the current action first.");
 const limit=Math.max(1,Math.min(answers.length,Number(options.limit)||answers.length));
 const dist=Array(7).fill(0),hardWords=[];let losses=0,total=0;
 for(let i=0;i<limit;i++){
  const target=answers[i];let pool=answers.slice(),localHistory=[],solved=0;
  for(let turn=1;turn<=6;turn++){
   let guess;
   if(turn===1)guess=byWord.get(OPENING);
   else{
    const list=pool.length<=6?pool:dictionary;
    const ranked=await evalSliced(list.filter(g=>!localHistory.some(h=>h.word===g.word)),pool);
    guess=byWord.get(ranked[0]&&ranked[0].word);
   }
   if(!guess)break;const code=scoreCode(guess,target);
   if(code===242){solved=turn;break;}
   pool=pool.filter(a=>scoreCode(guess,a)===code);
   localHistory.push({word:guess.word,code});
   if(!pool.length)break;
  }
  if(solved){dist[solved]++;total+=solved;if(solved>=5)hardWords.push(target.word);}else{losses++;dist[0]++;}
  if(i%5===0){status("Benchmark "+(i+1)+"/"+limit);await raf();}
 }
 const average=total/Math.max(1,limit-losses);
 console.table({"1/6":dist[1],"2/6":dist[2],"3/6":dist[3],"4/6":dist[4],"5/6":dist[5],"6/6":dist[6],losses});
 status("Benchmark done · avg "+average.toFixed(3)+" · losses "+losses);
 return {average,distribution:dist,losses,hardWords,tested:limit};
}
function renderRanks(){
 $("rankings").innerHTML=rankings.map((r,i)=>'<div class="rank"><b>'+(i+1)+". "+r.word.toUpperCase()+(r.isAnswer?" ★":"")+'</b><span>'+r.entropy.toFixed(3)+" bits · E "+r.expectedRemaining.toFixed(2)+"</span></div>").join("")||'<span class="muted">No rankings yet</span>';
}
function render(){
 if(!hud)return;$("count").textContent=candidates.length.toLocaleString();$("candidates").textContent=candidates.map(a=>a.word).join(", ");
}
async function loadList(url){
 const r=await fetch(url);if(!r.ok)throw Error("Dictionary HTTP "+r.status);
 return [...new Set((await r.text()).toLowerCase().match(/\b[a-z]{5}\b/g)||[])];
}
function buildHUD(){
 style=document.createElement("style");style.id="wordbot-v6-style";
 style.textContent=[
 "#wordbot-v6{position:fixed;top:80px;right:18px;width:330px;z-index:999999;background:#101522;color:#edf4ff;border:1px solid #3b4e6d;border-radius:14px;box-shadow:0 12px 45px #0009;font:13px system-ui;overflow:hidden}",
 "#wordbot-v6 *{box-sizing:border-box}#wordbot-v6 header{padding:12px;background:#1b2940;cursor:move;font-weight:900;color:#72d6ff;display:flex;justify-content:space-between}",
 "#wordbot-v6 main{padding:12px}#wordbot-v6 button,#wordbot-v6 select{background:#263b58;color:white;border:1px solid #496486;border-radius:7px;padding:7px 9px;cursor:pointer;margin:3px 2px}",
 "#wordbot-v6 .primary{background:#087db4}#wordbot-v6 .muted{color:#9fb1cc}#wordbot-v6 .next{font-size:27px;color:#62d5ff;font-weight:950;padding:8px 0;letter-spacing:3px}",
 "#wordbot-v6 .list{max-height:110px;overflow:auto;display:none;background:#0b101a;padding:7px;border-radius:7px;word-break:break-word}#wordbot-v6 .rank{display:flex;justify-content:space-between;border-bottom:1px solid #29374b;padding:5px 0;font-size:11px}"
 ].join("");
 document.head.appendChild(style);
 hud=document.createElement("section");hud.id="wordbot-v6";
 hud.innerHTML='<header id="wb6-drag"><span>💎 WORDBOT DIAMOND v6</span><span id="wb6-close">×</span></header><main><div class="muted">Surviving answer candidates</div><div id="wb6-count" style="font-size:22px;font-weight:900">—</div><button id="wb6-expand">Show candidates</button><div class="list" id="wb6-candidates"></div><div class="muted" style="margin-top:10px">VALIDATED NEXT GUESS</div><div class="next" id="wb6-next">SALET</div><div class="muted" id="wb6-status">Loading dictionaries…</div><div style="margin-top:8px"><button class="primary" id="wb6-step">Step</button><button id="wb6-auto">Auto-solve</button><button id="wb6-bench">Benchmark</button></div><label style="display:flex;gap:7px;align-items:center;margin-top:8px"><input type="checkbox" id="wb6-hard"> Hard Mode</label><label class="muted" style="display:block;margin-top:8px">Typing mode <select id="wb6-typing"><option value="raf">RAF · one key/frame</option><option value="burst">Burst · one frame</option><option value="timed">Timed · 65ms</option></select></label><div style="font-weight:800;margin-top:12px">Top guesses</div><div id="wb6-rankings"></div></main>';
 document.body.appendChild(hud);
 $("expand").onclick=()=>$("candidates").style.display=$("candidates").style.display==="block"?"none":"block";
 $("step").onclick=step;$("auto").onclick=autoSolve;$("bench").onclick=()=>benchmark().catch(e=>status(e.message));
 $("hard").onchange=async e=>{hardMode=e.target.checked;try{next(await suggest());renderRanks();}catch(x){status(x.message);}};
 $("typing").onchange=e=>typingMode=e.target.value;$("close").onclick=()=>window.WordBot&&window.WordBot.destroy();
 let drag=null;
 $("drag").addEventListener("pointerdown",e=>{if(e.target.id==="wb6-close")return;const r=hud.getBoundingClientRect();drag={x:e.clientX-r.left,y:e.clientY-r.top};$("drag").setPointerCapture(e.pointerId);});
 $("drag").addEventListener("pointermove",e=>{if(!drag)return;hud.style.left=(e.clientX-drag.x)+"px";hud.style.top=(e.clientY-drag.y)+"px";hud.style.right="auto";});
 $("drag").addEventListener("pointerup",()=>drag=null);$("drag").addEventListener("pointercancel",()=>drag=null);
}
async function init(){
 buildHUD();const lists=await Promise.all([loadList(URLS.guesses),loadList(URLS.answers)]);
 lists[1].forEach(w=>answerSet.add(w));dictionary=lists[0].map(record);answers=lists[1].map(record);
 byWord=new Map(dictionary.map(g=>[g.word,g]));for(const a of answers)if(!byWord.has(a.word))byWord.set(a.word,a);
 if(!byWord.has(OPENING))throw Error("SALET missing from valid guesses.");
 worker=makeWorker();
 observer=new MutationObserver(()=>{clearTimeout(scanTimer);scanTimer=setTimeout(()=>{if(!busy&&!destroyed)syncBoard().catch(e=>status(e.message));},350);});
 observer.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
 await syncBoard();if(!history.length)next(OPENING);
 status("Ready · "+dictionary.length.toLocaleString()+" guesses · "+answers.length.toLocaleString()+" answers");
 console.log("%c💎 WordBot Diamond v6 ready","font-size:20px;color:#55d5ff;font-weight:bold");
}
window.WordBot={
 version:VERSION,suggest,step,autoSolve,syncBoard,benchmark,pressKey,typeWord,
 score:(g,a)=>scoreCode(byWord.get(g),byWord.get(a)),
 get candidates(){return candidates.map(a=>a.word);},get history(){return history.map(r=>({...r}));},get rankings(){return rankings.map(r=>({...r}));},
 get hardMode(){return hardMode;},set hardMode(v){hardMode=!!v;if(hud)$("hard").checked=hardMode;},
 get typingMode(){return typingMode;},set typingMode(v){if(!["raf","burst","timed"].includes(v))throw Error("Choose raf, burst, or timed.");typingMode=v;if(hud)$("typing").value=v;},
 destroy(){destroyed=true;searchId++;observer&&observer.disconnect();clearTimeout(scanTimer);worker&&worker.terminate();if(hud)hud.remove();if(style)style.remove();delete window.WordBot;console.log("WordBot v6 stopped.");}
};
init().catch(e=>{console.error("WordBot v6 failed:",e);status("Load failed: "+e.message);});
})();