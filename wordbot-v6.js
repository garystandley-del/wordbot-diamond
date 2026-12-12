(async () => {
"use strict";
if (window.WordBot?.destroy) window.WordBot.destroy();

const VERSION="6.5";
const CFG={opening:"salet",candidateOnlyAt:3,lateCandidateOnlyAt:2,lateGameFromRow:4,entropyWeight:100,expectedWeight:0.45,worstWeight:0.25,candidateBonus:0.15,typingMode:"verified-raf",framesPerKey:2,waitMs:20000,keyTimeoutMs:1200,keyRetries:3};
const URLS={
 guesses:"https://gist.githubusercontent.com/dracos/dd0668f281e685bad51479e5acaadb93/raw/valid-wordle-words.txt",
 past:"https://raw.githubusercontent.com/eithan/wordlelist/main/words.txt",
 current:"https://raw.githubusercontent.com/eithan/wordlelist/main/current.txt",
 prior:"https://raw.githubusercontent.com/eithan/wordlelist/main/prior.txt",
 meta:"https://raw.githubusercontent.com/eithan/wordlelist/main/meta.json",
 dated:"https://raw.githubusercontent.com/SaltSaladd/WordleArchive/master/wordle_words.json"
};
const P=[1,3,9,27,81],sleep=ms=>new Promise(r=>setTimeout(r,ms)),raf=()=>new Promise(r=>requestAnimationFrame(r));
let destroyed=false,busy=false,hardMode=false,history=[],candidates=[],eliminatedMask=0;
let observer=null,scanTimer=0,worker=null,workerURL=null,jobId=0,lastSignature="",rankings=[],nextGuess=null,nextForSignature="";
const pending=new Map();

async function loadList(url){
 const r=await fetch(url,{cache:"no-cache"});
 if(!r.ok)throw Error("Dictionary HTTP "+r.status);
 return [...new Set((await r.text()).toLowerCase().match(/\b[a-z]{5}\b/g)||[])];
}
async function loadAnswerBook(){
 const fetchText=async url=>{const r=await fetch(url,{cache:"no-cache"});if(!r.ok)throw Error("Answer-book HTTP "+r.status+" at "+url);return r.text();};
 const [pastText,currentText,priorText,metaText,datedText]=await Promise.all([URLS.past,URLS.current,URLS.prior,URLS.meta,URLS.dated].map(fetchText));
 const words=new Set((pastText.match(/\b[a-z]{5}\b/gi)||[]).map(x=>x.toLowerCase()));
 for(const text of [currentText,priorText])for(const w of text.toLowerCase().match(/\b[a-z]{5}\b/g)||[])words.add(w);
 const meta=JSON.parse(metaText),dated=JSON.parse(datedText),scheduled=[];
 for(const [date,word] of Object.entries(dated)){if(date>=meta.wordle_date&&/^[A-Z]{5}$/i.test(word)){words.add(word.toLowerCase());scheduled.push({date,word:word.toLowerCase()});}}
 return {words:[...words],date:meta.wordle_date,scheduled};
}
const [guessWords,answerBook]=await Promise.all([loadList(URLS.guesses),loadAnswerBook()]);
const answerWords=answerBook.words;
const answerSet=new Set(answerWords);
function record(word){
 const chars=new Uint8Array(5);let mask=0;
 for(let i=0;i<5;i++){chars[i]=word.charCodeAt(i)-97;mask|=1<<chars[i];}
 return {word,chars,mask,answer:answerSet.has(word)};
}
const dictionary=guessWords.map(record),answers=answerWords.map(record);
const byWord=new Map(dictionary.concat(answers).map(x=>[x.word,x]));
if(!byWord.has(CFG.opening))throw Error("SALET is missing from the valid guess list.");

function scoreCode(g,a){
 const counts=new Uint8Array(26);let code=0;
 for(let i=0;i<5;i++){const x=g.chars[i],y=a.chars[i];if(x===y)code+=2*P[i];else counts[y]++;}
 for(let i=0;i<5;i++){if(g.chars[i]===a.chars[i])continue;const x=g.chars[i];if(counts[x]){code+=P[i];counts[x]--;}}
 return code;
}
function decode(code){let s="";for(let i=0;i<5;i++){const d=code%3;code=Math.floor(code/3);s+=d===2?"G":d===1?"Y":"B";}return s;}
function encode(s){let n=0;for(let i=0;i<5;i++)n+=(s[i]==="G"?2:s[i]==="Y"?1:0)*P[i];return n;}
function rebuildMask(rows){
 let absent=0,positive=0;
 for(const r of rows)for(let i=0;i<5;i++){const bit=1<<(r.word.charCodeAt(i)-97);if(r.pattern[i]==="B")absent|=bit;else positive|=bit;}
 return absent&~positive;
}
function matches(candidate,rows){
 if(candidate.mask&rebuildMask(rows))return false;
 return rows.every(r=>{const g=byWord.get(r.word);return g&&scoreCode(g,candidate)===r.code;});
}
function filterCandidates(rows){
 eliminatedMask=rebuildMask(rows);
 let found=answers.filter(a=>matches(a,rows));
 // Widen against the complete accepted-guess lexicon if the curated answer archive
 // leaves 0–1 possibilities. This catches valid answers missing from old archives.
 if(found.length<=1){
  const known=new Set(found.map(x=>x.word));
  for(const word of dictionary)if(!known.has(word.word)&&matches(word,rows)){found.push(word);known.add(word.word);}
 }
 return found;
}

function hardConstraints(rows){
 const green=Array(5).fill(null),forbid=Array.from({length:5},()=>new Set());
 const min=new Uint8Array(26),max=new Uint8Array(26).fill(5);
 for(const r of rows){
  const seen=new Uint8Array(26),gray=new Uint8Array(26);
  for(let i=0;i<5;i++){
   const c=r.word.charCodeAt(i)-97;
   if(r.pattern[i]==="G"){green[i]=c;min[c]++;seen[c]++;}
   else if(r.pattern[i]==="Y"){forbid[i].add(c);min[c]++;seen[c]++;}
   else gray[c]++;
  }
  for(let c=0;c<26;c++)if(gray[c])max[c]=Math.min(max[c],seen[c]);
 }
 return {green,forbid,min,max};
}
function matchesHardMode(item,rows){
 if(!rows.length)return true;
 const c=hardConstraints(rows),counts=new Uint8Array(26);
 for(let i=0;i<5;i++){
  const x=item.chars[i];counts[x]++;
  if(c.green[i]!==null&&c.green[i]!==x)return false;
  if(c.forbid[i].has(x))return false;
 }
 for(let x=0;x<26;x++)if(counts[x]<c.min[x]||counts[x]>c.max[x])return false;
 return true;
}

// Worker performs the exhaustive scoring; RAF is reserved for UI/input scheduling.
function workerMain(){
 const P=[1,3,9,27,81];
 function score(g,a){
  const counts=new Uint8Array(26);let code=0;
  for(let i=0;i<5;i++){if(g[i]===a[i])code+=2*P[i];else counts[a[i]]++;}
  for(let i=0;i<5;i++){if(g[i]===a[i])continue;if(counts[g[i]]){code+=P[i];counts[g[i]]--;}}
  return code;
 }
 self.onmessage=({data:d})=>{
  if(d.type!=="rank")return;
  const out=[],buckets=new Uint32Array(243),total=d.pool.length;
  for(let gi=0;gi<d.guesses.length;gi++){
   buckets.fill(0);const g=d.guesses[gi];let worst=0;
   for(const a of d.pool){const n=++buckets[score(g,a)];if(n>worst)worst=n;}
   let entropy=0,expected=0;
   for(const n of buckets){if(!n)continue;const p=n/total;entropy-=p*Math.log2(p);expected+=n*n/total;}
   const candidate=d.candidates.has(g.join(","));
   const points=entropy*d.weights.entropyWeight-expected*d.weights.expectedWeight-worst*d.weights.worstWeight+(candidate?d.weights.candidateBonus:0);
   out.push({chars:Array.from(g),entropy,worst,expectedRemaining:expected,candidate,points});
   if(gi%100===0)self.postMessage({type:"progress",id:d.id,done:gi,total:d.guesses.length});
  }
  out.sort((a,b)=>b.points-a.points);
  self.postMessage({type:"ranked",id:d.id,results:out.slice(0,12)});
 };
}
function onWorkerMessage({data:m}){
 const j=pending.get(m.id);if(!j)return;
 if(m.type==="progress"){setStatus("Worker scoring "+m.done+"/"+m.total);return;}
 if(m.type==="ranked"){
  pending.delete(m.id);clearTimeout(j.timeout);
  j.resolve(m.results.map(x=>({...x,word:x.chars.map(c=>String.fromCharCode(97+c)).join("")})));
 }
}
function createWorker(){
 try{workerURL=URL.createObjectURL(new Blob(["("+workerMain.toString()+")()"],{type:"text/javascript"}));worker=new Worker(workerURL);worker.onmessage=onWorkerMessage;worker.onerror=()=>setStatus("Worker error");}
 catch(e){worker=null;console.warn("Worker unavailable",e);}
}
function evalOne(guess,pool){
 const buckets=new Uint32Array(243);let worst=0;
 for(const answer of pool){const n=++buckets[scoreCode(guess,answer)];if(n>worst)worst=n;}
 let entropy=0,expected=0;
 for(const n of buckets)if(n){const p=n/pool.length;entropy-=p*Math.log2(p);expected+=n*n/pool.length;}
 const candidate=pool.some(a=>a.word===guess.word);
 return {word:guess.word,entropy,worst,expectedRemaining:expected,candidate,points:entropy*CFG.entropyWeight-expected*CFG.expectedWeight-worst*CFG.worstWeight+(candidate?CFG.candidateBonus:0)};
}
async function evalSliced(guesses,pool){
 const out=[];let i=0;
 while(i<guesses.length){
  if(destroyed)throw Error("Search stopped.");
  const start=performance.now();
  while(i<guesses.length&&performance.now()-start<6)out.push(evalOne(guesses[i++],pool));
  setStatus("RAF fallback search "+i+"/"+guesses.length);
  await raf();
 }
 out.sort((a,b)=>b.points-a.points);return out.slice(0,12);
}
function candidateThreshold(rows){return rows.length>=CFG.lateGameFromRow?CFG.lateCandidateOnlyAt:CFG.candidateOnlyAt;}
function rankGuesses(pool,rows){
 if(!pool.length)return Promise.resolve([]);
 if(pool.length===1)return Promise.resolve([{word:pool[0].word,entropy:0,worst:1,expectedRemaining:1,candidate:true,points:Infinity}]);
 let options=hardMode?dictionary.filter(w=>matchesHardMode(w,rows)):dictionary;
 const used=new Set(rows.map(r=>r.word));options=options.filter(w=>!used.has(w.word));
 if(pool.length<=candidateThreshold(rows))options=options.filter(w=>pool.some(a=>a.word===w.word));
 if(!options.length)return Promise.resolve([]);
 if(!worker)return evalSliced(options,pool);
 const id=++jobId,candidatesSet=new Set(pool.map(w=>Array.from(w.chars).join(",")));
 return new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{pending.delete(id);reject(Error("Worker timed out; unsafe synchronous fallback disabled."));},45000);
  pending.set(id,{resolve,reject,timeout});
  worker.postMessage({type:"rank",id,guesses:options.map(w=>Array.from(w.chars)),pool:pool.map(w=>Array.from(w.chars)),candidates:candidatesSet,weights:{entropyWeight:CFG.entropyWeight,expectedWeight:CFG.expectedWeight,worstWeight:CFG.worstWeight,candidateBonus:CFG.candidateBonus}});
 });
}
async function calculateSuggestion(){
 if(!history.length)return CFG.opening;
 if(!candidates.length)throw Error("CONTRADICTION: zero answer candidates. Verify tile colours/list; no guess will be made.");
 if(candidates.length===1)return candidates[0].word;
 rankings=await rankGuesses(candidates,history);
 if(!rankings.length)throw Error("No legal unused guess remains.");
 // Always use the exact first-ranked entry so the big suggestion,
 // top ranking row, Step and Auto-Solve all use the same word.
 return rankings[0].word;
}
async function suggest(){
 const sig=JSON.stringify(history);
 if(nextGuess&&nextForSignature===sig)return nextGuess;
 nextGuess=await calculateSuggestion();
 nextForSignature=sig;
 setNext(nextGuess);
 return nextGuess;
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
function setStatus(s){const n=hud?.querySelector("#wb-status");if(n)n.textContent=s;}
function setNext(s){const n=hud?.querySelector("#wb-next");if(n)n.textContent=(s||"—").toUpperCase();}
function renderRankings(rows){
 const n=hud?.querySelector("#wb-rankings");if(!n)return;
 n.innerHTML=rows.map((r,i)=>'<div class="rank"><b>'+(i+1)+". "+r.word.toUpperCase()+(r.candidate?" ✓":"")+'</b><span>'+r.entropy.toFixed(3)+" bits · worst "+r.worst+"</span></div>").join("")||'<span class="muted">No rankings</span>';
}
function render(){
 const count=hud?.querySelector("#wb-count"),list=hud?.querySelector("#wb-candidates");
 if(count)count.textContent=String(candidates.length)+(candidates.length?"":" · CONTRADICTION");
 if(list)list.textContent=candidates.map(x=>x.word).join(", ");
 renderRankings(rankings);
}
async function syncBoard(){
 const rows=readBoard();if(!rows)return false;
 const sig=JSON.stringify(rows);if(sig===lastSignature)return true;
 history=rows;lastSignature=sig;candidates=filterCandidates(rows);rankings=[];nextGuess=null;nextForSignature="";render();
 if(rows.some(r=>r.pattern==="GGGGG")){setStatus("Solved! 🎉");return true;}
 if(!candidates.length){setStatus("CONTRADICTION: zero valid answers. Stopped safely.");return false;}
 if(rows.length>=6){setStatus("No guesses remaining.");return true;}
 setStatus("Board read "+rows.length+"/6 · "+candidates.length+" answers");
 const next=await suggest();setNext(next);renderRankings(rankings);setStatus("Ready · "+candidates.length+" answer candidates");
 return true;
}
function pressKey(key){
 const aliases={ENTER:"↵",BACKSPACE:"←"},target=aliases[String(key).toUpperCase()]||String(key).toLowerCase();
 const b=[...document.querySelectorAll("button[data-key]")].find(x=>x.getAttribute("data-key")===target);
 if(!b)throw Error("Keyboard key not found: "+target);b.click();return true;
}
function activeRowLetters(){
 const tiles=[...document.querySelectorAll('[data-testid="tile"]')].slice(0,30);
 if(tiles.length!==30)return null;
 const rows=readBoard();
 const rowIndex=Math.min(rows?.length||0,5);
 return tiles.slice(rowIndex*5,rowIndex*5+5).map(t=>t.textContent.trim().toLowerCase()).join("");
}
async function waitFrames(n=CFG.framesPerKey){
 for(let i=0;i<n;i++)await raf();
}
async function waitForPrefix(prefix){
 const start=performance.now();
 while(performance.now()-start<CFG.keyTimeoutMs){
  const value=activeRowLetters();
  if(value!==null&&value.replace(/[^a-z]/g,"")===prefix)return true;
  await sleep(35);
 }
 return false;
}
async function verifiedKey(key,expectedPrefix){
 let lastError;
 for(let attempt=0;attempt<CFG.keyRetries;attempt++){
  await waitFrames();
  try{pressKey(key);}catch(e){lastError=e;}
  if(await waitForPrefix(expectedPrefix))return;
 }
 throw Error("Keyboard did not accept "+String(key).toUpperCase()+" after "+CFG.keyRetries+" attempts. Current row: "+(activeRowLetters()||"unavailable")+". No Enter was sent.");
}
async function typeWord(word,mode=CFG.typingMode){
 if(!/^[a-z]{5}$/.test(word))throw Error("Invalid five-letter guess.");
 let current=(activeRowLetters()||"").replace(/[^a-z]/g,"");
 if(current.length>5)throw Error("Could not read the active Wordle row.");
 // Clear any partial/stale input before typing the displayed suggestion.
 while(current.length){
  await waitFrames();pressKey("BACKSPACE");current=(activeRowLetters()||"").replace(/[^a-z]/g,"");
  if(current.length===5)throw Error("Could not clear the active row.");
 }
 let prefix="";
 for(const ch of word){
  prefix+=ch;
  await verifiedKey(ch,prefix);
 }
 if((activeRowLetters()||"").replace(/[^a-z]/g,"")!==word)throw Error("Typed row verification failed; Enter was not sent.");
 await waitFrames();pressKey("ENTER");
 await waitFrames();
}
async function waitForBoardChange(before){
 const start=performance.now();
 while(performance.now()-start<CFG.waitMs){await sleep(100);const rows=readBoard();if(rows&&JSON.stringify(rows)!==before)return true;}
 return false;
}
async function submitGuess(word){
 const before=JSON.stringify(readBoard()||[]);
 if(candidates.length<=candidateThreshold(history)&&!candidates.some(x=>x.word===word))throw Error("SAFETY BLOCK: "+word.toUpperCase()+" is not a surviving answer.");
 if(history.some(r=>r.word===word))throw Error("SAFETY BLOCK: refusing repeated guess "+word.toUpperCase()+".");
 nextGuess=word;setNext(word);setStatus("Typing "+word.toUpperCase()+" · verifying every key");
 await typeWord(word);
 if(!await waitForBoardChange(before))throw Error("No board update detected. NYT may ignore synthetic clicks; enter the displayed guess manually.");
 lastSignature="";await syncBoard();
}
async function step(){
 if(busy||destroyed)return;busy=true;
 try{await syncBoard();if(history.length>=6||history.some(r=>r.pattern==="GGGGG"))return;if(!candidates.length)throw Error("Contradiction; refusing to guess.");await submitGuess(await suggest());}
 catch(e){setStatus("Stopped: "+e.message);console.error(e);}finally{busy=false;}
}
async function autoSolve(){
 if(busy||destroyed)return;busy=true;
 try{
  await syncBoard();
  while(!destroyed&&history.length<6&&!history.some(r=>r.pattern==="GGGGG")){
   if(!candidates.length)throw Error("Contradiction; auto-solve halted.");
   await submitGuess(await suggest());
  }
 }catch(e){setStatus("Auto-solve stopped: "+e.message);console.error(e);}finally{busy=false;}
}

// Every simulated game owns its own rows and candidate pool; live state is untouched.
async function benchmark(options={}){
 if(busy)throw Error("Wait for current action to finish.");busy=true;
 const limit=Math.max(1,Math.min(answers.length,Number(options.limit)||answers.length));
 const distribution=Array(7).fill(0),failures=[];let total=0,solved=0;
 try{
  for(let i=0;i<limit;i++){
   const target=answers[i];let rows=[],pool=answers.slice(),solvedAt=0;
   for(let turn=1;turn<=6;turn++){
    let guess;
    if(turn===1)guess=byWord.get(CFG.opening);
    else{const ranked=await rankGuesses(pool,rows);guess=byWord.get(ranked[0]?.word);}
    if(!guess)break;
    const code=scoreCode(guess,target);
    if(code===242){solvedAt=turn;break;}
    rows=rows.concat([{word:guess.word,code,pattern:decode(code)}]);
    pool=pool.filter(a=>matches(a,rows));
    if(!pool.length)break;
   }
   if(solvedAt){distribution[solvedAt]++;total+=solvedAt;solved++;}
   else{distribution[0]++;failures.push(target.word);}
   if(i%10===0){setStatus("Benchmark "+(i+1)+"/"+limit);await sleep(0);}
  }
  const result={distribution,average:solved?total/solved:0,solved,losses:limit-solved,failures};
  console.table({"1/6":distribution[1],"2/6":distribution[2],"3/6":distribution[3],"4/6":distribution[4],"5/6":distribution[5],"6/6":distribution[6],losses:result.losses});
  console.log("WordBot Diamond v6.5 benchmark",result);
  setStatus("Benchmark complete · "+solved+"/"+limit+" · avg "+result.average.toFixed(3));return result;
 }finally{busy=false;}
}
function selfTest(){
 const tests=[],check=(name,fn)=>{try{fn();tests.push({test:name,pass:true});}catch(e){tests.push({test:name,pass:false,error:e.message});}};
 check("duplicate-letter feedback",()=>{const g=byWord.get("allee"),a=byWord.get("apple");if(g&&a)assert(decode(scoreCode(g,a))==="GYBYG","Expected GYBYG for ALLEE vs APPLE.");});
 check("feedback encode/decode",()=>{for(const p of ["GGGGG","BBBBB","GYBYG","YYBBB"])assert(decode(encode(p))===p,"Round-trip failed: "+p);});
 check("candidate exhaustion stays empty",()=>{const impossible=[{word:"zzzzz",pattern:"GGGGG",code:242}];assert(filterCandidates(impossible).length===0,"Impossible row did not exhaust answers.");});
 check("opening word exists",()=>assert(byWord.has(CFG.opening),"SALET unavailable."));
 console.table(tests);return tests;
}

const style=document.createElement("style");style.id="wordbot-v6-style";
style.textContent=[
"#wordbot-v6{position:fixed;top:80px;right:18px;width:330px;z-index:999999;background:#10141f;color:#eaf2ff;border:1px solid #34445f;border-radius:14px;box-shadow:0 12px 45px #0009;font:13px system-ui;overflow:hidden}",
"#wordbot-v6 *{box-sizing:border-box}#wordbot-v6 header{padding:12px;background:#18243a;cursor:move;font-weight:850;color:#64caff;display:flex;justify-content:space-between}",
"#wordbot-v6 main{padding:12px}#wordbot-v6 button{background:#243752;color:white;border:1px solid #405a7d;border-radius:7px;padding:7px 9px;cursor:pointer;font-weight:650;margin:3px 2px}",
"#wordbot-v6 button:hover{background:#34577e}#wordbot-v6 .primary{background:#087db4}#wordbot-v6 .muted{color:#9fb1cc}",
"#wordbot-v6 .next{font-size:26px;color:#5bd1ff;font-weight:900;padding:8px 0;letter-spacing:3px}",
"#wordbot-v6 .list{max-height:115px;overflow:auto;display:none;background:#0b101a;padding:7px;border-radius:7px;word-break:break-word}",
"#wordbot-v6 .rank{display:flex;justify-content:space-between;gap:8px;border-bottom:1px solid #29374b;padding:5px 0;font-size:11px}",
"#wordbot-v6 label{display:flex;gap:7px;align-items:center}#wordbot-v6 #wb-status{overflow-wrap:anywhere}"
].join("");document.head.appendChild(style);
const hud=document.createElement("section");hud.id="wordbot-v6";
hud.innerHTML=[
'<header id="wb-drag"><span>💎 WORDBOT DIAMOND v6.5</span><span id="wb-close" style="cursor:pointer">×</span></header>',
'<main><div class="muted">Surviving answer candidates</div><div id="wb-count" style="font-size:22px;font-weight:850">—</div>',
'<button id="wb-expand">Show candidates</button><div class="list" id="wb-candidates"></div>',
'<div class="muted" style="margin-top:10px">NEXT GUESS</div><div class="next" id="wb-next">SALET</div>',
'<div class="muted" id="wb-status">Loading dictionaries…</div>',
'<div style="margin-top:8px"><button class="primary" id="wb-step">Step</button><button id="wb-auto">Auto-Solve</button><button id="wb-bench">Benchmark</button></div>',
'<label style="margin-top:8px"><input type="checkbox" id="wb-hard"> Hard Mode</label>',
'<label style="margin-top:6px"><input type="checkbox" id="wb-paced"> Verify every key (2-frame pacing)</label>',
'<div style="font-weight:800;margin-top:12px">Top guesses</div><div id="wb-rankings"></div><button id="wb-tests">Run regression tests</button></main>'
].join("");document.body.appendChild(hud);
hud.querySelector("#wb-expand").onclick=()=>{const x=hud.querySelector("#wb-candidates");x.style.display=x.style.display==="block"?"none":"block";};
hud.querySelector("#wb-step").onclick=step;hud.querySelector("#wb-auto").onclick=autoSolve;
hud.querySelector("#wb-bench").onclick=()=>benchmark().catch(e=>setStatus(e.message));
hud.querySelector("#wb-tests").onclick=selfTest;
hud.querySelector("#wb-hard").onchange=e=>{hardMode=e.target.checked;suggest().then(setNext).catch(x=>setStatus(x.message));};
hud.querySelector("#wb-paced").checked=true;hud.querySelector("#wb-paced").onchange=e=>{e.target.checked=true;setStatus("Every key is verified before the next is sent");};
hud.querySelector("#wb-close").onclick=()=>window.WordBot?.destroy();
let drag=null;const header=hud.querySelector("#wb-drag");
header.addEventListener("pointerdown",e=>{if(e.target.id==="wb-close")return;const r=hud.getBoundingClientRect();drag={x:e.clientX-r.left,y:e.clientY-r.top};header.setPointerCapture(e.pointerId);});
header.addEventListener("pointermove",e=>{if(!drag)return;hud.style.left=(e.clientX-drag.x)+"px";hud.style.top=(e.clientY-drag.y)+"px";hud.style.right="auto";});
header.addEventListener("pointerup",()=>drag=null);header.addEventListener("pointercancel",()=>drag=null);

createWorker();
observer=new MutationObserver(()=>{clearTimeout(scanTimer);scanTimer=setTimeout(()=>{if(!busy&&!destroyed)syncBoard().catch(e=>setStatus(e.message));},350);});
observer.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
window.WordBot={
 version:VERSION,config:CFG,answerBook:{date:answerBook.date,count:answerWords.length,scheduled:answerBook.scheduled},suggest,step,autoSolve,syncBoard,benchmark,selfTest,pressKey,typeWord,
 score:(g,a)=>decode(scoreCode(byWord.get(g),byWord.get(a))),
 get candidates(){return candidates.map(x=>x.word);},get history(){return history.map(x=>({...x}));},
 get rankings(){return rankings.map(x=>({...x}));},get hardMode(){return hardMode;},
 set hardMode(v){hardMode=!!v;hud.querySelector("#wb-hard").checked=hardMode;},
 get typingMode(){return "verified-raf";},
 set typingMode(v){if(v!=="verified-raf")throw Error("v6.5 uses verified typing.");CFG.typingMode=v;},
 destroy(){
  destroyed=true;observer?.disconnect();clearTimeout(scanTimer);
  for(const j of pending.values()){clearTimeout(j.timeout);j.reject(Error("WordBot destroyed."));}pending.clear();
  worker?.terminate();if(workerURL)URL.revokeObjectURL(workerURL);hud.remove();style.remove();delete window.WordBot;
  console.log("WordBot Diamond v6.5 stopped.");
 }
};
render();
syncBoard().then(()=>{setStatus("v6.5 ready · "+candidates.length+" answers · "+(worker?"Worker search":"Worker unavailable"));console.log("%c💎 WORDBOT DIAMOND v6.5 READY","font-size:22px;color:#00caff;font-weight:bold");console.log("WordBot.suggest(), .step(), .autoSolve(), .benchmark(), .selfTest(), .destroy()");})
.catch(e=>setStatus("Startup: "+e.message));
})().catch(e=>console.error("WordBot Diamond v6.5 failed:",e));