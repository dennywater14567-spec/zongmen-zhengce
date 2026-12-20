// 宗門政策：掌門令 後端 — Supabase Edge Function
// AI 裁定在前端跑（免費 AI 端點），後端負責權威夾限：數值上限、冷卻、政策上限、新手護盾
const SUPA_URL = Deno.env.get("SUPABASE_URL")!;
const SUPA_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CORS = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Allow-Methods":"GET, POST, OPTIONS"};
async function sha256(s: string){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
const rand=(n:number)=>[...crypto.getRandomValues(new Uint8Array(n))].map(x=>x.toString(16).padStart(2,"0")).join("");
async function loadDb(){
 const r=await fetch(`${SUPA_URL}/rest/v1/zongmen_store?id=eq.main&select=data`,{headers:{apikey:SUPA_KEY,Authorization:`Bearer ${SUPA_KEY}`}});
 const rows=await r.json();const db=rows[0]?.data??{users:{},sessions:{},chat:[],feed:[]};
 db.users??={};db.sessions??={};db.chat??=[];db.feed??=[];return db;
}
async function saveDb(db:any){
 await fetch(`${SUPA_URL}/rest/v1/zongmen_store`,{method:"POST",
  headers:{apikey:SUPA_KEY,Authorization:`Bearer ${SUPA_KEY}`,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates"},
  body:JSON.stringify({id:"main",data:db,updated_at:new Date().toISOString()})});
}
// ===== 遊戲數字（與前端 docs/index.html 引擎完全相同）=====
const CAPS:any={self:{lingshi:[-250,400],disciples:[-10,30],power:[-15,40],fame:[-15,30]},
 target:{lingshi:[-120,200],disciples:[-8,15],power:[-12,20],fame:[-12,20]}};
const FLOORS:any={lingshi:0,disciples:5,power:10,fame:-Infinity};
const KEYS=["lingshi","disciples","power","fame"];
const MAX_POLICIES=3,COOLDOWN_MS=30000,POLICY_MAX=80,SHIELD_MS=86400000;
/*NPC-SEED-START*/
// NPC 宗門保留在線上版（沒真人時世界不空）；明確標記 npc，永不冒充真人、不登入、不聊天、不主動出招
const NPC_SECTS=[
 ["玄天宗","正道",8000,800,900,500],["金剛寺","正道",5000,600,800,420],["百花谷","正道",6000,500,650,450],
 ["御獸宗","正道",4500,550,750,380],["天陣宗","正道",5500,450,700,400],["天蠱宗","魔道",7000,650,850,300],
 ["血煞門","魔道",4000,500,820,180],["陰魂宗","魔道",4800,520,780,200],["魅影門","魔道",4200,480,720,220],
 ["屍傀宗","魔道",4600,600,760,150],["神器宗","中立",12000,400,600,350],["仙丹宗","中立",11000,380,550,380],
 ["文墨書院","中立",8000,450,400,600]];
function isNPCSectName(name:any){return NPC_SECTS.some((a:any)=>a[0]===String(name||"").trim());}
function seedNPCs(db:any){ // 冪等：已存在就保留現有數值，絕不重置或重複建立
 let changed=false;
 for(const a of NPC_SECTS){const id="npc:"+a[0];const old=db.users[id];
  if(old){if(!old.npc){old.npc=true;changed=true;}continue;}
  db.users[id]={username:id,leader:"NPC 掌門",sect:a[0],faction:a[1],guest:false,npc:true,
   lingshi:a[2],disciples:a[3],power:a[4],fame:a[5],policies:[],pending:[],
   allies:[],allyRequests:[],lastAttackAt:0,
   createdAt:0,lastPolicyAt:0,lastIncomeAt:Date.now()};changed=true;}
 return changed;
}
/*NPC-SEED-END*/
function clampDelta(d:any,kind:string){
 const out:any={};
 for(const k of KEYS){const v=Math.round(+(d&&d[k])||0);
  out[k]=Math.max(CAPS[kind][k][0],Math.min(CAPS[kind][k][1],v));}
 return out;
}
function applyDelta(u:any,delta:any,shield:boolean){
 const applied:any={};
 for(const k of KEYS){
  let v=delta[k]||0;
  if(shield&&v<0)v=Math.trunc(v/2); // 新手護盾：負面效果減半
  const nv=Math.max(FLOORS[k],(u[k]||0)+v);
  applied[k]=nv-(u[k]||0);u[k]=nv;
 }
 return applied;
}
function applyIncome(u:any,now:number){
 let total=0;const rate=60+buildingEffects(u).passiveBonus;
 if(!u.lastIncomeAt)u.lastIncomeAt=now;
 else{
  const elapsed=now-u.lastIncomeAt;
  if(elapsed>=259200000){u.lingshi+=rate*72;u.lastIncomeAt=now;total+=rate*72;}
  else if(elapsed>0){const gain=Math.floor(elapsed/3600000*rate);
   u.lingshi+=gain;u.lastIncomeAt+=gain*3600000/rate;total+=gain;}
 }
 return total+applyPolicyYield(u,now).lingshi+applyBuildingYield(u,now).lingshi;
}
// 生效政策持續收益：依頒布時 AI 判定的變化量換算每小時收益（與前端引擎相同）
// 舊政策（更新前頒布、無收益資料）統一每小時 +36 靈石，從更新後開始算，不追溯
function policyYield(delta:any,policyYieldPct?:number){
 const d=delta||{},pos=(k:string)=>Math.max(0,d[k]||0);
 const base=d.lingshi>0?Math.min(120,Math.max(15,Math.round(d.lingshi*3/10)))
   :(pos("disciples")+pos("power")+pos("fame")>0?45:0);
 return {lingshi:Math.round(base*(1+(policyYieldPct||0)/100)),
  disciples:pos("disciples")?1:0,power:pos("power")?Math.min(2,Math.max(1,Math.round(d.power/15))):0,
  fame:pos("fame")?1:0};
}
function applyPolicyYield(u:any,now:number){
 const total:any={lingshi:0,disciples:0,power:0,fame:0};
 const levelMult=1+sectLevel(u.fame).bonusPct/100; // 宗門等級：政策靈石收益加成
 for(const p of u.policies||[]){
  if(!p.yield){p.yield={lingshi:36,disciples:0,power:0,fame:0};p.yieldV2=true;p.lastYieldAt=now;p.yieldAcc={};continue;}
  if(!p.lastYieldAt){p.lastYieldAt=now;continue;}
  if(p.yield&&p.yield.lingshi===12&&!p.yieldV2){p.yield.lingshi=36;p.yieldV2=true;} // 舊收益自動變3倍
  const hours=Math.min(72,(now-p.lastYieldAt)/3600000); // 最多累積 72 小時
  if(hours<=0)continue;
  p.yieldAcc=p.yieldAcc||{};
  for(const k of KEYS){
   p.yieldAcc[k]=(p.yieldAcc[k]||0)+hours*(p.yield[k]||0)*(k==="lingshi"?levelMult:1);
   const g=Math.floor(p.yieldAcc[k]);p.yieldAcc[k]-=g;
   u[k]=(u[k]||0)+g;total[k]+=g;
  }
  p.lastYieldAt=now;
 }
 return total;
}

// ===== 宗門建設（建築 AI 生成，功能種類/數值後端權威夾限）=====
const BUILDING_KINDS:any={
 lingshiYield:{min:10,max:60},passiveBonus:{min:10,max:50},
 disciplesYield:{min:1,max:3},powerYield:{min:1,max:4},fameYield:{min:1,max:3},
 policyYieldPct:{min:5,max:25},cooldownCut:{min:2,max:6}};
const BUILDING_MAX_LEVEL=5,BUILDING_REGEN_COST=500;
function clampBuilding(b:any){
 if(!b||!BUILDING_KINDS[b.kind])return null;
 const k=BUILDING_KINDS[b.kind];
 const name=String(b.name||"").trim().slice(0,12),desc=String(b.desc||"").trim().slice(0,60);
 if(name.length<2||!desc||/[A-Za-z]{3,}/.test(name+desc))return null;
 return {name,desc,kind:b.kind,
  value:Math.max(k.min,Math.min(k.max,Math.round(+b.value||k.min))),
  cost:Math.max(300,Math.min(2000,Math.round(+b.cost||800))),
  level:0,lastYieldAt:0,yieldAcc:{}};
}
function validateBuildings(list:any){
 if(!Array.isArray(list)||list.length!==10)return null;
 const out:any[]=[],kindCount:any={};
 for(const b of list){
  const c=clampBuilding(b);if(!c)return null;
  kindCount[c.kind]=(kindCount[c.kind]||0)+1;
  if(kindCount[c.kind]>2)return null;
  out.push(c);
 }
 return out;
}
function buildingEffects(u:any){
 const e:any={lingshiYield:0,passiveBonus:0,disciplesYield:0,powerYield:0,fameYield:0,policyYieldPct:0,cooldownCut:0};
 for(const b of u.buildings||[])if(b.level>0&&e[b.kind]!==undefined)e[b.kind]+=b.value*b.level;
 return e;
}
function effectiveCooldownMs(u:any){
 return Math.max(10000,COOLDOWN_MS-buildingEffects(u).cooldownCut*1000);
}
function buildCost(b:any){
 return b.level>=BUILDING_MAX_LEVEL?null:Math.round(b.cost*Math.pow(1.8,b.level));
}
function applyBuildingYield(u:any,now:number){
 const total:any={lingshi:0,disciples:0,power:0,fame:0};
 const statOf:any={lingshiYield:"lingshi",disciplesYield:"disciples",powerYield:"power",fameYield:"fame"};
 for(const b of u.buildings||[]){
  const stat=statOf[b.kind];
  if(!stat||!(b.level>0))continue;
  if(!b.lastYieldAt){b.lastYieldAt=now;continue;}
  const hours=Math.min(72,(now-b.lastYieldAt)/3600000);
  if(hours<=0)continue;
  b.yieldAcc=b.yieldAcc||{};
  b.yieldAcc[stat]=(b.yieldAcc[stat]||0)+hours*b.value*b.level;
  const g=Math.floor(b.yieldAcc[stat]);b.yieldAcc[stat]-=g;
  u[stat]=(u[stat]||0)+g;total[stat]+=g;
  b.lastYieldAt=now;
 }
 return total;
}
// ===== 秘境探險 =====
const EXPLORE_COOLDOWN_MS=3600000;
const EXPLORE_CAPS:any={lingshi:[-100,300],disciples:[-5,15],power:[-10,30],fame:[-10,20]};
function clampExplore(d:any){
 const out:any={};
 for(const k of KEYS){const v=Math.round(+(d&&d[k])||0);
  out[k]=Math.max(EXPLORE_CAPS[k][0],Math.min(EXPLORE_CAPS[k][1],v));}
 return out;
}

/*FEATURES-START*/
// ===== 攻打與外交 / 每日世界事件 / 宗門等級稱號（前後端同一組數字）=====
const LEVELS=[{fame:0,title:"無名小宗",bonusPct:0},{fame:200,title:"地方名門",bonusPct:10},
 {fame:500,title:"一方霸主",bonusPct:20},{fame:1000,title:"修仙界巨擘",bonusPct:30},
 {fame:2000,title:"仙朝",bonusPct:40}];
function sectLevel(fame:any){
 const f=+fame||0;let idx=0;
 LEVELS.forEach((l,i)=>{if(f>=l.fame)idx=i;});
 const cur=LEVELS[idx],next=LEVELS[idx+1]||null;
 return {index:idx,title:cur.title,bonusPct:cur.bonusPct,
  nextTitle:next?next.title:null,nextFame:next?next.fame:null,
  fameToNext:next?next.fame-f:0};
}
function policyLingshiRate(sect:any){ // 含等級加成的政策靈石收益/小時
 const mult=1+sectLevel(sect.fame).bonusPct/100;
 return (sect.policies||[]).reduce((a:number,p:any)=>a+((p.yield&&p.yield.lingshi)||36)*mult,0);
}
function hourlyLingshi(sect:any){ // 畫面顯示的總收益/小時（被動+建築+政策含等級加成）
 return Math.round(60+buildingEffects(sect).passiveBonus+buildingEffects(sect).lingshiYield
  +policyLingshiRate(sect));
}
const WORLD_EVENTS=[
 {name:"靈石礦脈出世",icon:"⛏️",desc:"深山靈石礦脈出世，各宗搶著開採",
  hint:"政策提到礦脈、開採、靈石、靈脈",keywords:["礦","開採","靈石","靈脈","挖"]},
 {name:"妖獸潮",icon:"🐗",desc:"妖獸潮衝擊山門，守山獵妖的宗門大出風頭",
  hint:"政策提到妖獸、獵妖、守山、討伐",keywords:["妖獸","獸潮","獵妖","守山","護山","討伐","防禦","妖"]},
 {name:"正魔大戰",icon:"⚔️",desc:"正魔兩道開戰，站隊結盟的宗門聲勢大漲",
  hint:"政策提到正道、魔道、宣戰、結盟、征伐",keywords:["正道","魔道","宣戰","結盟","聯盟","征伐","攻打","戰"]},
 {name:"秘境開啟",icon:"🗺️",desc:"上古秘境開啟，探險尋寶正是時候",
  hint:"政策提到秘境、探險、尋寶、遺跡",keywords:["秘境","探險","尋寶","遺跡","洞府","探秘"]},
 {name:"丹藥大會",icon:"💊",desc:"丹藥大會開幕，丹藥藥材價格翻倍",
  hint:"政策提到丹藥、煉丹、藥材",keywords:["丹","藥","煉丹","藥材"]},
 {name:"飛劍大賽",icon:"🗡️",desc:"飛劍大賽開打，劍修宗門萬眾矚目",
  hint:"政策提到飛劍、劍術、演武、御劍",keywords:["飛劍","劍","演武","御劍","比劍"]},
 {name:"天降祥瑞",icon:"🌈",desc:"天降祥瑞，廣收弟子、講道傳法最得人心",
  hint:"政策提到招募、收徒、弟子、講道、慶典",keywords:["祥瑞","祭天","祈福","慶典","招募","收徒","廣收","弟子","講道","傳道"]},
 {name:"商隊雲集",icon:"🏪",desc:"各路商隊雲集坊市，做生意收費的宗門賺翻了",
  hint:"政策提到商貿、通商、坊市、快遞、租賃、收費",keywords:["商","貿易","通商","坊市","快遞","運費","收費","租賃","出租","票號","匯兌","賣","買"]}];
function taipeiDateStr(now:any){
 return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",
  year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
}
function dailyEvent(now:any){ // 依台北日期 deterministic 輪替，8 天一輪
 const ds=taipeiDateStr(now),parts=ds.split("-").map(Number);
 const days=Math.floor(Date.UTC(parts[0],parts[1]-1,parts[2])/86400000);
 return {...WORLD_EVENTS[((days%8)+8)%8],date:ds};
}
function eventMatches(policy:any,ev:any){
 const t=String(policy||"");
 return !!ev&&ev.keywords.some((k:string)=>t.includes(k));
}
function eventBoostSelfDelta(delta:any,matched:any){ // 命中事件：靈石收益加倍，仍受既有上限 400 夾限
 const out:any={...delta};let doubled=false;
 if(matched&&out.lingshi>0){
  const nv=Math.min(CAPS.self.lingshi[1],out.lingshi*2);
  doubled=nv>out.lingshi;out.lingshi=nv;
 }
 return {delta:out,doubled};
}
const ATTACK_COOLDOWN_MS=14400000,ALLY_NPC_FAME=100;
function attackChance(attPower:any,defPower:any){ // 戰力326打550約三成、打100約八成七
 const a=Math.max(10,+attPower||10),d=Math.max(10,+defPower||10);
 const p=Math.pow(a,1.62)/(Math.pow(a,1.62)+Math.pow(d,1.62));
 return Math.max(0.05,Math.min(0.95,p));
}
function resolveAttack(att:any,def:any,roll:any){
 const chance=attackChance(att.power,def.power),win=roll<chance;
 const loot=win?Math.min(500,Math.floor(Math.max(0,def.lingshi)*0.10)):0;
 let disciplesLost=0;
 if(!win){
  disciplesLost=Math.max(2,Math.min(20,Math.round((att.disciples||0)*0.05)));
  disciplesLost=Math.min(disciplesLost,Math.max(0,(att.disciples||0)-5)); // 不打到歸零
 }
 return {win,chance,loot,disciplesLost,attFame:win?5:-3,defFame:win?-5:3};
}
function attackGate(me:any,target:any,now:any){
 if(!target)return {ok:false,reason:"找不到這個宗門"};
 const myId=me.id||me.username,tgId=target.id||target.username;
 if(target===me||(myId&&tgId&&myId===tgId))return {ok:false,reason:"不能攻打自己的宗門"};
 if((me.allies||[]).includes(tgId))return {ok:false,reason:"盟友不能攻打"};
 if(!target.npc&&target.createdAt&&now-target.createdAt<SHIELD_MS)
  return {ok:false,reason:"新手護盾中（創立24小時內不能被打）"};
 const wait=ATTACK_COOLDOWN_MS-(now-(me.lastAttackAt||0));
 if(me.lastAttackAt&&wait>0)
  return {ok:false,reason:"攻打冷卻中，還剩 "+Math.ceil(wait/60000)+" 分鐘",waitSec:Math.ceil(wait/1000)};
 return {ok:true,reason:""};
}
function allyGate(me:any,target:any){
 if(!target)return {ok:false,reason:"找不到這個宗門"};
 const myId=me.id||me.username,tgId=target.id||target.username;
 if(target===me||(myId&&tgId&&myId===tgId))return {ok:false,reason:"不能跟自己結盟"};
 if((me.allies||[]).includes(tgId))return {ok:false,reason:"已經是盟友了"};
 if(target.npc&&(me.fame||0)<ALLY_NPC_FAME)
  return {ok:false,reason:"聲望要 "+ALLY_NPC_FAME+" 才能與 NPC 結盟（你目前 "+(me.fame||0)+"）"};
 const reqFrom=target.allyRequestsFrom||(target.allyRequests||[]).map((r:any)=>r.fromId);
 if(reqFrom.includes(myId))return {ok:false,reason:"已送出結盟申請，等對方回覆"};
 return {ok:true,reason:""};
}
/*FEATURES-END*/

function pub(u:any){
 return {id:u.username,leader:u.leader,sect:u.sect,faction:u.faction,guest:!!u.guest,npc:!!u.npc,
  lingshi:u.lingshi,disciples:u.disciples,power:u.power,fame:u.fame,
  policies:u.policies,createdAt:u.createdAt,shield:!u.npc&&Date.now()-u.createdAt<SHIELD_MS,
  title:sectLevel(u.fame).title,levelBonusPct:sectLevel(u.fame).bonusPct,
  allies:u.allies||[],allyRequestsFrom:(u.allyRequests||[]).map((r:any)=>r.fromId)};
}
function pubMe(u:any){return {...pub(u),pending:u.pending,lastPolicyAt:u.lastPolicyAt,buildings:u.buildings||[],lastExploreAt:u.lastExploreAt||0,
 level:sectLevel(u.fame),allyRequests:u.allyRequests||[],lastAttackAt:u.lastAttackAt||0};}
function send(code:number,obj:any){return new Response(JSON.stringify(obj),{status:code,headers:{...CORS,"Content-Type":"application/json"}})}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:CORS});
 const url=new URL(req.url);const path=url.pathname.replace(/^.*\/zongmen/,"")||"/api/state";
 const db=await loadDb();const seeded=seedNPCs(db);let body:any={};
 if(req.method==="POST"){try{body=await req.json()}catch{}}
 const token=(req.headers.get("authorization")||"").replace("Bearer ","");
 const me=token?db.users[db.sessions[await sha256(token)]]:null;
 async function newSession(u:any){const t=rand(24);db.sessions[await sha256(t)]=u.username;return t}
 function makeUser(username:string,leader:string,sect:string,faction:string,guest:boolean){
  const now=Date.now();
  const u:any={username,leader:String(leader).slice(0,12),sect:String(sect).slice(0,12),
   faction:["正道","魔道","中立"].includes(faction)?faction:"中立",guest:!!guest,npc:false,
   lingshi:1000,disciples:50,power:100,fame:0,policies:[],pending:[],
   buildings:[],allies:[],allyRequests:[],lastAttackAt:0,
   createdAt:now,lastPolicyAt:0,lastIncomeAt:now,lastExploreAt:0};
  db.users[username]=u;
  db.feed.unshift({headline:`🌟 ${u.sect} 創立，掌門 ${u.leader}（${u.faction}）踏入修仙界！`,
   sect:u.sect,policy:"創立宗門",at:now});
  db.feed=db.feed.slice(0,100);
  return u;
 }
 function checkSectName(){
  if(isNPCSectName(body.sect))return "「"+String(body.sect).trim()+"」是 NPC 宗門的名字，不能冒充，請換一個宗門名";
  return null;
 }
 function checkAccount(){
  const un=String(body.username||"").toLowerCase();
  if(!/^[a-z0-9_]{3,20}$/.test(un))return {error:"帳號要 3–20 個英文小寫/數字/底線"};
  if(String(body.password||"").length<6)return {error:"密碼至少 6 碼"};
  if(db.users[un])return {error:"帳號已被使用"};
  return {un};
 }
 try{
  if(path==="/api/state"){
   const gained=me&&!me.npc?applyIncome(me,Date.now()):0;
   if(seeded||gained>0||(me&&!me.npc&&((me.policies||[]).length||(me.buildings||[]).length)))await saveDb(db);
   const all=Object.values(db.users);
   return send(200,{me:me&&!me.npc?pubMe(me):null,
    sects:all.map((u:any)=>pub(u)),
    realPlayers:all.filter((u:any)=>!u.npc).length,
    npcSects:all.filter((u:any)=>u.npc).length,
    feed:db.feed.slice(0,50),chat:db.chat.slice(-60),event:dailyEvent(Date.now())});
  }
  if(path==="/api/guest"){
   if(!body.leader||!body.sect)return send(400,{error:"先填掌門名和宗門名"});
   const nameErr=checkSectName();if(nameErr)return send(400,{error:nameErr});
   const u=makeUser("guest_"+rand(4),body.leader,body.sect,body.faction,true);
   const t=await newSession(u);await saveDb(db);return send(200,{token:t,me:pubMe(u)});
  }
  if(path==="/api/register"){
   if(!body.leader||!body.sect)return send(400,{error:"先填掌門名和宗門名"});
   const nameErr=checkSectName();if(nameErr)return send(400,{error:nameErr});
   const c:any=checkAccount();if(c.error)return send(400,{error:c.error});
   const u=makeUser(c.un,body.leader,body.sect,body.faction,false);
   u.salt=rand(8);u.pass=await sha256(u.salt+body.password);
   const t=await newSession(u);await saveDb(db);return send(200,{token:t,me:pubMe(u)});
  }
  if(path==="/api/login"){
   const u=db.users[String(body.username||"").toLowerCase()];
   if(!u||!u.pass||(await sha256(u.salt+String(body.password||"")))!==u.pass)
    return send(401,{error:"帳號或密碼錯誤"});
   applyIncome(u,Date.now());
   const t=await newSession(u);await saveDb(db);return send(200,{token:t,me:pubMe(u)});
  }
  if(!me||me.npc)return send(401,{error:"先創立宗門"});
  if(path==="/api/claim"){
   const c:any=checkAccount();if(c.error)return send(400,{error:c.error});
   const old=me.username;delete db.users[old];me.username=c.un;me.guest=false;
   me.salt=rand(8);me.pass=await sha256(me.salt+body.password);db.users[c.un]=me;
   for(const k in db.sessions)if(db.sessions[k]===old)db.sessions[k]=c.un;
   for(const k in db.users){const u=db.users[k];
    if(u.allies)u.allies=u.allies.map((a:any)=>a===old?c.un:a);
    if(u.allyRequests)for(const r of u.allyRequests)if(r.fromId===old)r.fromId=c.un;}
   await saveDb(db);return send(200,{me:pubMe(me)});
  }
  if(path==="/api/policy"){
   const now=Date.now();
   const policy=String(body.policy||"").trim();
   if(!policy||policy.length>POLICY_MAX)return send(400,{error:"政策要 1–"+POLICY_MAX+" 字"});
   if(me.policies.length>=MAX_POLICIES)
    return send(400,{error:"同時最多生效 "+MAX_POLICIES+" 條政策，先廢止一條"});
   const wait=effectiveCooldownMs(me)-(now-(me.lastPolicyAt||0));
   if(wait>0)return send(400,{error:"政策冷卻中，還剩 "+Math.ceil(wait/1000)+" 秒"});
   let target=null;
   if(body.targetId){
    target=db.users[String(body.targetId)];
    if(!target||target===me)return send(400,{error:"找不到這個宗門"});
   }
   applyIncome(me,now);
   const ev=dailyEvent(now),evMatched=eventMatches(policy,ev);
   const boosted=eventBoostSelfDelta(clampDelta(body.self,"self"),evMatched);
   const appliedSelf=applyDelta(me,boosted.delta,false);
   let appliedTarget=null;
   if(target){
    if(!target.npc)applyIncome(target,now); // NPC 無被動收入
    const shield=!target.npc&&now-target.createdAt<SHIELD_MS; // NPC 無新手護盾
    appliedTarget=applyDelta(target,clampDelta(body.target,"target"),shield);
    if(!target.npc){ // NPC 不收通知、不會反制
     target.pending.push(`📜 ${me.sect} 掌門 ${me.leader} 頒布「${policy}」，波及你的宗門`+
      (shield?"（新手護盾已減半負面效果）":"")+"。你可以頒布政策反制。");
     target.pending=target.pending.slice(-20);
    }
   }
   const yld=policyYield(appliedSelf,buildingEffects(me).policyYieldPct);
   me.policies.push({text:policy,at:now,yield:yld,lastYieldAt:now,yieldAcc:{}});me.lastPolicyAt=now;
   const headline=String(body.headline||policy).slice(0,80);
   db.feed.unshift({headline,sect:me.sect,policy,at:now});
   db.feed=db.feed.slice(0,100);
   await saveDb(db);
   return send(200,{me:pubMe(me),appliedSelf,appliedTarget,yield:yld,
    targetSect:target?target.sect:null,
    event:{name:ev.name,icon:ev.icon,matched:evMatched,doubled:boosted.doubled}});
  }

  if(path==="/api/buildings"){
   const list=validateBuildings(body.buildings);
   if(!list)return send(400,{error:"建築圖紙不合規格（要恰好10樣、功能不重複太多），請重新生成"});
   const now=Date.now();applyIncome(me,now);
   if(body.regen){
    if(!(me.buildings||[]).length)return send(400,{error:"還沒有建築圖紙，先免費生成一次"});
    if(me.lingshi<BUILDING_REGEN_COST)
     return send(400,{error:"靈石不足：重新生成需要 "+BUILDING_REGEN_COST+"，你只有 "+me.lingshi});
    me.lingshi-=BUILDING_REGEN_COST;
    me.buildings=[...(me.buildings||[]).filter((b:any)=>b.level>0),...list];
   }else{
    if((me.buildings||[]).length)return send(400,{error:"建築圖紙已生成，要換一批請用重新生成"});
    me.buildings=list;
   }
   await saveDb(db);return send(200,{me:pubMe(me)});
  }
  if(path==="/api/build"){
   const now=Date.now();applyIncome(me,now); // 先結算再扣錢，加成不追溯
   const b=(me.buildings||[])[+body.index];
   if(!b)return send(400,{error:"找不到這棟建築"});
   if(b.level>=BUILDING_MAX_LEVEL)return send(400,{error:"「"+b.name+"」已滿級"});
   const cost=buildCost(b);
   if(me.lingshi<cost)return send(400,{error:"靈石不足：需要 "+cost+"，你只有 "+me.lingshi});
   me.lingshi-=cost;b.level+=1;b.lastYieldAt=now;
   await saveDb(db);return send(200,{me:pubMe(me),building:b,cost});
  }
  if(path==="/api/explore"){
   const now=Date.now();
   const wait=EXPLORE_COOLDOWN_MS-(now-(me.lastExploreAt||0));
   if(me.lastExploreAt&&wait>0)
    return send(400,{error:"秘境冷卻中，還剩 "+Math.ceil(wait/60000)+" 分鐘"});
   applyIncome(me,now);
   const applied=applyDelta(me,clampExplore(body.self),false);
   me.lastExploreAt=now;
   const headline=String(body.headline||"秘境探險").slice(0,80);
   db.feed.unshift({headline,sect:me.sect,policy:"秘境探險",at:now});
   db.feed=db.feed.slice(0,100);
   await saveDb(db);return send(200,{me:pubMe(me),applied});
  }
  if(path==="/api/repeal"){
   const i=+body.index;
   if(!(i>=0&&i<me.policies.length))return send(400,{error:"找不到這條政策"});
   const removed=me.policies.splice(i,1)[0];
   await saveDb(db);return send(200,{me:pubMe(me),removed});
  }
  if(path==="/api/ack"){me.pending=[];await saveDb(db);return send(200,{me:pubMe(me)});}
  if(path==="/api/chat"){
   const text=String(body.text||"").trim().slice(0,200);
   if(!text)return send(400,{error:"訊息不能空"});
   db.chat.push({who:me.leader,sect:me.sect,text,at:Date.now()});
   db.chat=db.chat.slice(-200);
   await saveDb(db);return send(200,{ok:true});
  }

  if(path==="/api/attack"){
   const now=Date.now();
   const target=db.users[String(body.targetId||"")];
   if(!target)return send(400,{error:"找不到這個宗門"});
   me.allies??=[];target.allies??=[];
   const gate=attackGate({...me,id:me.username},{...target,id:target.username},now);
   if(!gate.ok)return send(400,{error:gate.reason});
   applyIncome(me,now);
   if(!target.npc)applyIncome(target,now); // NPC 無被動收入
   const res=resolveAttack(me,target,Math.random());
   me.lastAttackAt=now; // 先進冷卻：重送請求不能重複搶錢
   if(res.win){target.lingshi-=res.loot;me.lingshi+=res.loot;}
   else me.disciples-=res.disciplesLost;
   me.fame+=res.attFame;target.fame+=res.defFame;
   const headline=res.win
    ?`⚔️ ${me.sect} 攻打 ${target.sect} 大勝，搶得靈石 ${res.loot}！`
    :`⚔️ ${me.sect} 攻打 ${target.sect} 敗退，折損弟子 ${res.disciplesLost}。`;
   db.feed.unshift({headline,sect:me.sect,policy:"攻打"+target.sect,at:now});
   db.feed=db.feed.slice(0,100);
   if(!target.npc){
    target.pending.push(res.win
     ?`⚔️ ${me.sect} 掌門 ${me.leader} 攻打你的宗門，搶走靈石 ${res.loot}。你可以攻打回去或頒布政策反制。`
     :`⚔️ ${me.sect} 掌門 ${me.leader} 攻打你的宗門，被你的弟子擊退了！`);
    target.pending=target.pending.slice(-20);
   }
   await saveDb(db);
   return send(200,{me:pubMe(me),battle:{...res,chancePct:Math.round(res.chance*100),
    targetSect:target.sect,headline}});
  }
  if(path==="/api/ally"){
   const now=Date.now();
   const target=db.users[String(body.targetId||"")];
   if(!target)return send(400,{error:"找不到這個宗門"});
   me.allies??=[];target.allies??=[];me.allyRequests??=[];target.allyRequests??=[];
   // 對方先申請過我：按結盟視同接受
   const incoming=me.allyRequests.findIndex((r:any)=>r.fromId===target.username);
   if(incoming>=0&&!target.npc){
    me.allyRequests.splice(incoming,1);
    if(!me.allies.includes(target.username))me.allies.push(target.username);
    if(!target.allies.includes(me.username))target.allies.push(me.username);
    db.feed.unshift({headline:`🤝 ${me.sect} 與 ${target.sect} 結為盟友，互不攻打！`,
     sect:me.sect,policy:"結盟",at:now});
    db.feed=db.feed.slice(0,100);
    target.pending.push(`🤝 ${me.sect} 掌門 ${me.leader} 接受了你的結盟申請，你們是盟友了。`);
    target.pending=target.pending.slice(-20);
    await saveDb(db);
    return send(200,{me:pubMe(me),allied:true,message:"已與 "+target.sect+" 結為盟友！"});
   }
   const gate=allyGate({...me,id:me.username},{...target,id:target.username});
   if(!gate.ok)return send(400,{error:gate.reason});
   if(target.npc){ // NPC：聲望>=100 自動接受（gate 已擋不足者）
    if(!me.allies.includes(target.username))me.allies.push(target.username);
    if(!target.allies.includes(me.username))target.allies.push(me.username);
    db.feed.unshift({headline:`🤝 ${me.sect} 與 ${target.sect}（NPC）結為盟友，互不攻打！`,
     sect:me.sect,policy:"結盟",at:now});
    db.feed=db.feed.slice(0,100);
    await saveDb(db);
    return send(200,{me:pubMe(me),allied:true,message:target.sect+" 接受結盟，你們是盟友了！"});
   }
   target.allyRequests.push({fromId:me.username,fromSect:me.sect,fromLeader:me.leader,at:now});
   target.pending.push(`🤝 ${me.sect} 掌門 ${me.leader} 向你提出結盟申請，登入後可在宗門頁接受或拒絕。`);
   target.pending=target.pending.slice(-20);
   await saveDb(db);
   return send(200,{me:pubMe(me),pending:true,
    message:"已向 "+target.sect+" 送出結盟申請，等對方掌門回覆。"});
  }
  if(path==="/api/ally-respond"){
   const now=Date.now();
   me.allies??=[];me.allyRequests??=[];
   const fromId=String(body.fromId||"");
   const idx=me.allyRequests.findIndex((r:any)=>r.fromId===fromId);
   if(idx<0)return send(400,{error:"找不到這份結盟申請"});
   const req=me.allyRequests.splice(idx,1)[0];
   const other=db.users[fromId];
   if(body.accept&&other){
    other.allies??=[];
    if(!me.allies.includes(fromId))me.allies.push(fromId);
    if(!other.allies.includes(me.username))other.allies.push(me.username);
    db.feed.unshift({headline:`🤝 ${me.sect} 與 ${other.sect} 結為盟友，互不攻打！`,
     sect:me.sect,policy:"結盟",at:now});
    db.feed=db.feed.slice(0,100);
    if(!other.npc){other.pending.push(`🤝 ${me.sect} 掌門 ${me.leader} 接受了你的結盟申請，你們是盟友了。`);
     other.pending=other.pending.slice(-20);}
    await saveDb(db);
    return send(200,{me:pubMe(me),allied:true,message:"已與 "+other.sect+" 結為盟友！"});
   }
   if(other&&!other.npc){other.pending.push(`🤝 ${me.sect} 掌門 ${me.leader} 婉拒了你的結盟申請。`);
    other.pending=other.pending.slice(-20);}
   await saveDb(db);
   return send(200,{me:pubMe(me),allied:false,message:"已拒絕 "+req.fromSect+" 的結盟申請。"});
  }
  return send(404,{error:"unknown"});
 }catch(e){return send(500,{error:"伺服器錯誤"})}
});
