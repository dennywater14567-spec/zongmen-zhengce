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
const COOLDOWN_MS=30000,POLICY_MAX=80,SHIELD_MS=86400000;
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
/*CLEANUP-START*/
// 一次性清理（2026-12-20 杜曜安核准）：空殼天工門＋全部嘉豪測試/驗證宗門。
// 只刪清單上 exact id 且宗門名/掌門同時符合者，避免 id 重用誤刪真人；
// 不是公開刪除端點，隨每次請求冪等執行，清單 id 不存在就跳過。
// 日後實測新增的測試宗門用完後，把 [id,宗門名,掌門] 加進此清單再部署即可清掉。
const CLEANUP_SECTS=[
 ["guest_597b78bf","天工門","夜袍客"],
 ["jiahao_grind","嘉豪肝度驗證二號","嘉豪"],
 ["guest_2d741cee","嘉豪測試宗門","嘉豪"],
 ["guest_4efe79ce","嘉豪冷卻測試宗","嘉豪"],
 ["guest_5ded37b4","嘉豪建設測試二號","嘉豪"],
 ["guest_748e84a6","嘉豪肝度驗證","嘉豪"],
 ["guest_8f26106a","嘉豪冷卻測試二號","嘉豪"],
 ["guest_a414295f","嘉豪三功能驗證","嘉豪"],
 ["jiahao_slot_test","嘉豪政策位驗證","嘉豪"],
 ["jiahao_slot_test2","嘉豪政策位驗證二號","嘉豪"]];
function cleanupTestSects(db){
 const removed=new Set(),removedNames=new Set();
 for(const a of CLEANUP_SECTS){const u=db.users[a[0]];
  if(!u||u.npc||u.sect!==a[1]||u.leader!==a[2])continue;
  delete db.users[a[0]];removed.add(a[0]);
  if(a[1]!=="天工門")removedNames.add(a[1]);} // 天工門與真人同名，不用名字清 feed/chat 以免誤刪他的紀錄
 if(!removed.size)return false;
 for(const k in db.sessions)if(removed.has(db.sessions[k]))delete db.sessions[k];
 for(const k in db.users){const u=db.users[k];
  if(u.allies)u.allies=u.allies.filter(x=>!removed.has(x));
  if(u.allyRequests)u.allyRequests=u.allyRequests.filter(r=>!removed.has(r.fromId));}
 db.feed=(db.feed||[]).filter(f=>!removedNames.has(f.sect));
 db.chat=(db.chat||[]).filter(c=>!removedNames.has(c.sect));
 return true;
}
/*CLEANUP-END*/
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
 const levelMult=1+sectLevel(u.fame).bonusPct/100; // 宗門等級：政策靈石收益加成（疊在位序倍率之上）
 const settle=(p,rate,endAt)=>{
  if(!p.yield){p.yield={lingshi:36,disciples:0,power:0,fame:0};p.yieldV2=true;p.lastYieldAt=now;p.yieldAcc={};return;}
  if(!p.lastYieldAt){p.lastYieldAt=now;return;}
  if(p.yield&&p.yield.lingshi===12&&!p.yieldV2){p.yield.lingshi=36;p.yieldV2=true;} // 舊收益自動變3倍
  const until=Math.min(now,endAt||now);
  const hours=Math.min(72,(until-p.lastYieldAt)/3600000); // 最多累積 72 小時；詔令只算到到期時刻
  if(hours<=0){if(endAt&&now>=endAt)p.lastYieldAt=endAt;return;}
  p.yieldAcc=p.yieldAcc||{};
  for(const k of KEYS){
   p.yieldAcc[k]=(p.yieldAcc[k]||0)+hours*(p.yield[k]||0)*rate*(k==="lingshi"?levelMult:1);
   const g=Math.floor(p.yieldAcc[k]);p.yieldAcc[k]-=g;
   u[k]=(u[k]||0)+g;total[k]+=g;
  }
  p.lastYieldAt=until;
 };
 (u.policies||[]).forEach((p,i)=>settle(p,slotRateForIndex(i),null)); // 主政策依位序倍率
 for(const d of u.decrees||[])settle(d,DECREE_RATE,d.expiresAt||now); // 詔令五成、到期止算
 if(u.decrees)u.decrees=u.decrees.filter(d=>!d.expiresAt||d.expiresAt>now); // 到期自動移除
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
function policyLingshiRate(sect:any,now?:any){ // 政策靈石收益/小時：位序倍率（詔令五成）x 等級加成，與結算一致
 const mult=1+sectLevel(sect.fame).bonusPct/100;
 const main=(sect.policies||[]).reduce((a:number,p:any,i:number)=>a+((p.yield&&p.yield.lingshi)||36)*slotRateForIndex(i)*mult,0);
 const decree=activeDecrees(sect,now||Date.now()).reduce((a:number,p:any)=>a+((p.yield&&p.yield.lingshi)||0)*DECREE_RATE*mult,0);
 return main+decree;
}
function hourlyLingshi(sect:any,now?:any){ // 畫面顯示的總收益/小時（被動+建築+政策含等級加成）
 return Math.round(60+buildingEffects(sect).passiveBonus+buildingEffects(sect).lingshiYield
  +policyLingshiRate(sect,now));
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
/*GRIND-START*/
// ===== 肝度系統：討伐妖獸 / 每日委託 / 弟子培養與裝備鍛造（前後端同一組數字）=====
const STAMINA_MAX=100,STAMINA_REGEN_MS=300000,HUNT_COST=10; // 體力上限100、每5分鐘回1、討伐一次扣10
const MATERIALS={xuantie:{name:"玄鐵",icon:"⛏️"},lingmu:{name:"靈木",icon:"🪵"},
 neidan:{name:"妖獸內丹",icon:"🔮"},xuanjing:{name:"玄晶",icon:"💠"}};
const EQUIP_ITEMS={sword:{name:"飛劍",icon:"🗡️"},armor:{name:"護甲",icon:"🛡️"},arm:{name:"機關臂",icon:"🦾"}};
const EQUIP_MAX_LEVEL=10;
function equipBonusAt(level){ // 單件裝備該等級的總戰力加成（增量8,10,12,…）
 let b=0;for(let i=1;i<=level;i++)b+=6+2*i;return b;
}
function equipPowerBonus(u){
 const e=u.equip||{};let b=0;
 for(const k in EQUIP_ITEMS)b+=equipBonusAt(e[k]||0);
 return b;
}
function forgeCost(item,level){ // level -> level+1 的費用；前期便宜、後期變貴
 if(level>=EQUIP_MAX_LEVEL)return null;
 const cost={lingshi:Math.round(100*Math.pow(1.6,level)),
  xuantie:3+2*level,lingmu:2+level,neidan:level>=3?level-2:0,xuanjing:level>=7?level-6:0};
 return cost;
}
function talentFromDisciples(n){ // 既有弟子換算資質：凡品70% / 良才25% / 天才5%，總數不變
 const tian=Math.round(n*0.05),liang=Math.round(n*0.25);
 return {fan:Math.max(0,n-liang-tian),liang,tian};
}
function syncTalent(u){ // 弟子總數變動時同步資質分布（增減先動凡品，不讓弟子消失）
 if(!u.talent)u.talent=talentFromDisciples(u.disciples||0);
 const total=u.talent.fan+u.talent.liang+u.talent.tian,diff=(u.disciples||0)-total;
 if(diff>0){const add=talentFromDisciples(diff);
  u.talent.fan+=add.fan;u.talent.liang+=add.liang;u.talent.tian+=add.tian;}
 else if(diff<0){let cut=-diff;
  for(const k of ["fan","liang","tian"]){const c=Math.min(u.talent[k],cut);u.talent[k]-=c;cut-=c;if(!cut)break;}}
 return u.talent;
}
function ensureGrind(u,now){ // 舊宗門補預設值（冪等，不動既有數值）
 if(!u.stamina)u.stamina={v:STAMINA_MAX,at:now};
 if(!u.materials)u.materials={xuantie:0,lingmu:0,neidan:0,xuanjing:0};
 for(const k in MATERIALS)if(u.materials[k]==null)u.materials[k]=0;
 if(!u.equip)u.equip={sword:0,armor:0,arm:0};
 for(const k in EQUIP_ITEMS)if(u.equip[k]==null)u.equip[k]=0;
 syncTalent(u);
 if(u.battle===undefined)u.battle=null;
 if(!u.quests||now-(u.quests.checkedAt||0)>=60000){ // 日期檢查每分鐘最多一次
  const today=taipeiDateStr(now);
  if(!u.quests||u.quests.date!==today) // 跨日換新委託，未領獎勵失效（畫面明說）
   u.quests={date:today,progress:{},claimed:[],chestClaimed:false};
  u.quests.checkedAt=now;
 }
 return u;
}
function staminaState(u,now){ // 依時間回復（離線也回），回傳目前體力與回復時間
 ensureGrind(u,now);
 const s=u.stamina;
 if(s.v<STAMINA_MAX){
  const gained=Math.floor((now-s.at)/STAMINA_REGEN_MS);
  if(gained>0){s.v=Math.min(STAMINA_MAX,s.v+gained);
   s.at=s.v>=STAMINA_MAX?now:s.at+gained*STAMINA_REGEN_MS;}
 }else s.at=now;
 return {v:s.v,max:STAMINA_MAX,
  nextInSec:s.v>=STAMINA_MAX?0:Math.ceil((STAMINA_REGEN_MS-(now-s.at))/1000),
  fullInSec:s.v>=STAMINA_MAX?0:Math.ceil(((STAMINA_MAX-s.v)*STAMINA_REGEN_MS-(now-s.at))/1000)};
}
function addStamina(u,n,now){const st=staminaState(u,now);
 u.stamina.v=Math.min(STAMINA_MAX,st.v+n);if(u.stamina.v>=STAMINA_MAX)u.stamina.at=now;
 return u.stamina.v;}
const MONSTER_NAMES=["赤眼妖狼","鐵甲野豬","毒霧蜘蛛","山魈","玄水蟒","烈焰獅","石魔","九尾狐妖","雷翼雕","吞天獸"];
function monsterForWave(wave,rng){
 const hp=Math.round(100*Math.pow(1.30,wave-1)+wave*12);
 const atk=Math.round(12*Math.pow(1.18,wave-1)+wave*2);
 return {name:MONSTER_NAMES[Math.min(MONSTER_NAMES.length-1,
   Math.floor(rng()*3)+Math.min(7,wave-1))],hp,maxHp:hp,atk};
}
function playerBattleStats(u){ // 跟宗門戰力（含裝備加成，已計入 power）掛鉤
 const p=u.power||100;
 return {maxHp:Math.round(100+p*0.45),atk:Math.round(16+p*0.11)};
}
function emptyLoot(){return {lingshi:0,disciples:0,power:0,
 materials:{xuantie:0,lingmu:0,neidan:0,xuanjing:0}};}
function waveLoot(wave,rng){
 const loot=emptyLoot();
 loot.lingshi=6+3*wave+Math.floor(rng()*4);
 loot.materials.xuantie=1+(rng()<0.4?1:0)+(wave>=6?1:0);
 loot.materials.lingmu=(rng()<0.7?1:0)+(wave>=4&&rng()<0.4?1:0);
 if(rng()<0.05+wave*0.04)loot.materials.neidan=1;
 if(wave>=7&&rng()<0.2)loot.materials.xuanjing=1;
 if(wave%3===0)loot.power=1;
 if(rng()<0.15)loot.disciples=1;
 return loot;
}
function mergeLoot(a,b){a.lingshi+=b.lingshi;a.disciples+=b.disciples;a.power+=b.power;
 for(const k in MATERIALS)a.materials[k]+=b.materials[k];return a;}
function settleLoot(u,loot,mult){ // mult=1 撤退全額、0.5 戰敗減半；回傳實際入帳
 const got=emptyLoot();
 got.lingshi=Math.floor(loot.lingshi*mult);u.lingshi+=got.lingshi;
 got.disciples=Math.floor(loot.disciples*mult);u.disciples+=got.disciples;
 got.power=Math.floor(loot.power*mult);u.power+=got.power;
 for(const k in MATERIALS){got.materials[k]=Math.floor(loot.materials[k]*mult);
  u.materials[k]+=got.materials[k];}
 syncTalent(u);return got;
}
function startHunt(u,now,rng){
 ensureGrind(u,now);
 if(u.battle)return {error:"已經在討伐中，先打完或撤退"};
 const st=staminaState(u,now);
 if(st.v<HUNT_COST)return {error:"體力不足：討伐需要 "+HUNT_COST+"，你只有 "+st.v+
  "（每5分鐘回1點，約 "+Math.ceil(st.nextInSec/60)+" 分鐘後回下一點）"};
 u.stamina.v-=HUNT_COST;
 const stats=playerBattleStats(u);
 u.battle={wave:1,php:stats.maxHp,maxHp:stats.maxHp,atk:stats.atk,guard:false,
  monster:monsterForWave(1,rng),loot:emptyLoot(),startedAt:now,log:[]};
 bumpQuest(u,"huntRun",now);
 return {battle:u.battle,stamina:u.stamina.v};
}
function huntMove(u,move,rng,now){
 ensureGrind(u,now);
 const b=u.battle;if(!b)return {error:"沒有進行中的討伐"};
 if(!["sword","puppet","armor"].includes(move))return {error:"出招不對"};
 const m=b.monster,log=[];
 let dmg=0,healed=0;
 if(move==="sword")dmg=Math.round(b.atk*(0.85+rng()*0.75));       // 高傷有波動
 else if(move==="puppet")dmg=Math.round(b.atk*0.92);              // 穩定中傷
 else{healed=Math.min(b.maxHp-b.php,Math.round(b.maxHp*0.07));    // 格擋+小回血
  b.php+=healed;b.guard=true;}
 if(dmg>0){m.hp-=dmg;log.push((move==="sword"?"⚔️ 飛劍斬":"🤖 傀儡衝鋒")+"造成 "+dmg+" 傷害");}
 if(healed>0||move==="armor")log.push("🛡️ 機關護甲格擋，回復 "+healed+" 血，下一次受傷減半");
 if(m.hp<=0){ // 贏下這一波
  const loot=waveLoot(b.wave,rng);mergeLoot(b.loot,loot);
  log.push("🎉 擊敗第 "+b.wave+" 波"+m.name+"！累積獎勵靈石 "+b.loot.lingshi);
  bumpQuest(u,"huntWave",now);
  b.wave+=1;b.guard=false;b.monster=monsterForWave(b.wave,rng);
  b.log=log.slice(-6);
  return {battle:b,log,waveWon:true,loot};
 }
 let taken=Math.round(m.atk*(0.8+rng()*0.4));
 if(b.guard){taken=Math.round(taken*0.5);b.guard=false;}
 b.php-=taken;log.push(m.name+"反擊，你受 "+taken+" 傷害");
 if(b.php<=0){ // 戰敗：累積獎勵減半結算
  const got=settleLoot(u,b.loot,0.5);const waves=b.wave-1;
  u.battle=null;
  return {battle:null,log,defeated:true,waves,got,
   message:"戰敗！打到第 "+b.wave+" 波倒下，累積獎勵減半領取。"};
 }
 b.log=log.slice(-6);
 return {battle:b,log};
}
function retreatHunt(u,now){
 ensureGrind(u,now);
 const b=u.battle;if(!b)return {error:"沒有進行中的討伐"};
 const got=settleLoot(u,b.loot,1);const waves=b.wave-1;
 u.battle=null;
 if(waves>0)bumpQuest(u,"huntRetreat",now);
 return {battle:null,waves,got,message:"撤退成功，累積獎勵全額領取！"};
}
// ===== 每日委託 =====
const QUEST_CORE=[
 {id:"policy1",type:"policy",target:1,text:"頒布 1 條政策",reward:{lingshi:30}},
 {id:"explore1",type:"explore",target:1,text:"秘境探險 1 次",reward:{lingshi:25,xuantie:2}},
 {id:"huntRun2",type:"huntRun",target:2,text:"討伐妖獸 2 場",reward:{lingshi:30,lingmu:3}},
 {id:"huntWave6",type:"huntWave",target:6,text:"討伐擊敗妖獸 6 波",reward:{lingshi:40,neidan:1}},
 {id:"forge1",type:"forge",target:1,text:"鍛造裝備 1 次",reward:{lingshi:35,xuantie:3}},
 {id:"chat1",type:"chat",target:1,text:"在論道台發言 1 次",reward:{lingshi:20}}];
const QUEST_EXTRA=[
 {id:"attack1",type:"attack",target:1,text:"攻打其他宗門 1 次",reward:{lingshi:45}},
 {id:"build1",type:"build",target:1,text:"建造或升級建築 1 次",reward:{lingshi:35,lingmu:3}},
 {id:"recruit1",type:"recruit",target:1,text:"招募弟子 1 次",reward:{lingshi:30}},
 {id:"policy2",type:"policy",target:2,text:"頒布 2 條政策",reward:{lingshi:50}},
 {id:"huntWave12",type:"huntWave",target:12,text:"討伐擊敗妖獸 12 波",reward:{lingshi:60,xuanjing:1}},
 {id:"forge2",type:"forge",target:2,text:"鍛造裝備 2 次",reward:{lingshi:55,neidan:1}},
 {id:"huntRetreat2",type:"huntRetreat",target:2,text:"討伐獲勝後撤退領獎 2 次",reward:{stamina:30}},
 {id:"ally1",type:"ally",target:1,text:"結盟或回覆結盟申請 1 次",reward:{lingshi:40}}];
const QUEST_CHEST={lingshi:150,xuantie:6,lingmu:6,neidan:2,stamina:50};
function dailyQuests(dateStr){ // 核心6 + 依日期輪替4 = 10 個，一天做得完
 const parts=String(dateStr).split("-").map(Number);
 const days=Math.floor(Date.UTC(parts[0],parts[1]-1,parts[2])/86400000);
 const extra=[];for(let i=0;i<4;i++)extra.push(QUEST_EXTRA[((days+i)%QUEST_EXTRA.length+QUEST_EXTRA.length)%QUEST_EXTRA.length]);
 return [...QUEST_CORE,...extra];
}
function bumpQuest(u,type,now){
 ensureGrind(u,now);
 u.quests.progress[type]=(u.quests.progress[type]||0)+1;
}
function questList(u,now){
 ensureGrind(u,now);
 return dailyQuests(u.quests.date).map(q=>({...q,
  progress:Math.min(q.target,u.quests.progress[q.type]||0),
  done:(u.quests.progress[q.type]||0)>=q.target,
  claimed:u.quests.claimed.includes(q.id)}));
}
function grantReward(u,reward,now){
 const got={};
 for(const k in reward){
  if(k==="lingshi"){u.lingshi+=reward[k];got.lingshi=reward[k];}
  else if(k==="stamina"){got.stamina=addStamina(u,reward[k],now);}
  else if(MATERIALS[k]){u.materials[k]+=reward[k];got[k]=reward[k];}
 }
 return got;
}
function claimQuest(u,id,now){
 ensureGrind(u,now);
 const q=dailyQuests(u.quests.date).find(x=>x.id===id);
 if(!q)return {error:"找不到這個委託（可能已跨日刷新）"};
 if(u.quests.claimed.includes(id))return {error:"這個委託獎勵已領過"};
 if((u.quests.progress[q.type]||0)<q.target)return {error:"委託還沒完成："+q.text};
 u.quests.claimed.push(id);
 return {got:grantReward(u,q.reward,now),quest:q};
}
function claimChest(u,now){
 ensureGrind(u,now);
 const list=questList(u,now);
 if(list.some(q=>!q.claimed))return {error:"10 個委託獎勵都領完才能開寶箱（已領 "+
  list.filter(q=>q.claimed).length+"/10）"};
 if(u.quests.chestClaimed)return {error:"今日寶箱已開過"};
 u.quests.chestClaimed=true;
 return {got:grantReward(u,QUEST_CHEST,now)};
}
// ===== 鍛造與招募 =====
function forgeEquip(u,item,rng,now){
 ensureGrind(u,now);
 if(!EQUIP_ITEMS[item])return {error:"找不到這件裝備"};
 const level=u.equip[item];
 if(level>=EQUIP_MAX_LEVEL)return {error:EQUIP_ITEMS[item].name+"已滿級"};
 const cost=forgeCost(item,level);
 if(u.lingshi<cost.lingshi)return {error:"靈石不足：需要 "+cost.lingshi+"，你只有 "+u.lingshi};
 for(const k in MATERIALS)if(cost[k]>0&&u.materials[k]<cost[k])
  return {error:MATERIALS[k].name+"不足：需要 "+cost[k]+"，你只有 "+u.materials[k]+"（討伐妖獸會掉）"};
 u.lingshi-=cost.lingshi;
 for(const k in MATERIALS)u.materials[k]-=cost[k]||0;
 const crit=rng()<0.10&&level+2<=EQUIP_MAX_LEVEL; // 10% 大成功多升一級，永不失敗爆裝
 const newLevel=level+(crit?2:1);
 const powerGain=equipBonusAt(newLevel)-equipBonusAt(level);
 u.equip[item]=newLevel;u.power+=powerGain;
 bumpQuest(u,"forge",now);
 return {item,level:newLevel,crit,powerGain,cost};
}
const RECRUIT_COST=150,RECRUIT_COUNT=5;
function recruitDisciples(u,rng,now){
 ensureGrind(u,now);
 if(u.lingshi<RECRUIT_COST)return {error:"靈石不足：招募需要 "+RECRUIT_COST+"，你只有 "+u.lingshi};
 u.lingshi-=RECRUIT_COST;
 const got={fan:0,liang:0,tian:0};
 for(let i=0;i<RECRUIT_COUNT;i++){
  const r=rng();
  if(r<0.05)got.tian++;else if(r<0.30)got.liang++;else got.fan++;
 }
 u.disciples+=RECRUIT_COUNT;
 u.talent.fan+=got.fan;u.talent.liang+=got.liang;u.talent.tian+=got.tian;
 const powerGain=got.liang*1+got.tian*4; // 良才+1戰力、天才+4戰力
 u.power+=powerGain;
 bumpQuest(u,"recruit",now);
 return {got,powerGain,cost:RECRUIT_COST};
}
function rewardText(r){
 const parts=[];
 for(const k in r||{}){
  if(k==="lingshi")parts.push("💎靈石 +"+r[k]);
  else if(k==="stamina")parts.push("⚡體力 +"+r[k]);
  else if(MATERIALS[k])parts.push(MATERIALS[k].icon+MATERIALS[k].name+" +"+r[k]);
 }
 return parts.join("、");
}
/*GRIND-END*/
/*SLOT-START*/
// ===== 政策位擴充：等級解鎖 + 議事堂建築 + 臨時詔令（前後端同一組數字）=====
// 主政策上限 = 等級位（無名小宗3→地方名門4→一方霸主5→巨擘6→仙朝7）+ 議事堂位（3級+1、5級+2）
// 收益倍率依現行排序位置：第1-3條100%、第4條80%、第5條70%、第6條起60%（即時正收益與每小時收益同倍率，代價不打折）
// 臨時詔令：主政策外2位、生效24小時、收益五成；事件先加倍再五成（命中=回到100%），等級加成另外疊在靈石收益上
const BASE_POLICY_SLOTS=3,MAX_DECREES=2,DECREE_MS=86400000,DECREE_RATE=0.5,DECREE_COOLDOWN_MS=30000;
const COUNCIL_COST=600;
function slotRateForIndex(i){return i<3?1:i===3?0.8:i===4?0.7:0.6;}
function councilBuilding(sect){return (sect.buildings||[]).find(b=>b.kind==="policySlots")||null;}
function councilSlots(sect){const b=councilBuilding(sect);const lv=b?(b.level||0):0;
 return lv>=5?2:lv>=3?1:0;}
function policySlots(sect){
 const lv=sectLevel(sect.fame),levelSlots=BASE_POLICY_SLOTS+lv.index;
 const buildingSlots=councilSlots(sect),cb=councilBuilding(sect);
 return {levelSlots,buildingSlots,total:levelSlots+buildingSlots,decreeMax:MAX_DECREES,
  councilLevel:cb?(cb.level||0):0,title:lv.title,nextTitle:lv.nextTitle,fameToNext:lv.fameToNext};
}
function ensureSlots(u){ // 舊宗門補詔令欄位與議事堂（冪等，不動既有建築與政策）
 if(!Array.isArray(u.decrees))u.decrees=[];
 if(u.lastDecreeAt==null)u.lastDecreeAt=0;
 if(!councilBuilding(u)){
  const name=u.faction==="魔道"?"魔議殿":u.faction==="正道"?"議事堂":"議事廳";
  u.buildings=u.buildings||[];
  u.buildings.push({name,desc:"宗門議事之所，蓋到3級主政策位+1、5級再+1",
   kind:"policySlots",value:1,cost:COUNCIL_COST,level:0,lastYieldAt:0,yieldAcc:{}});
 }
 return u;
}
function activeDecrees(sect,now){
 return (sect.decrees||[]).filter(d=>!d.expiresAt||d.expiresAt>now);
}
function scaleSelfDelta(delta,rate){ // 正收益打折、代價不打折
 const out={};
 for(const k of KEYS){const v=(delta&&delta[k])||0;out[k]=v>0?Math.round(v*rate):v;}
 return out;
}
function scaleTargetDelta(delta,rate){ // 對對方的影響整體依倍率（往零縮）
 const out={};
 for(const k of KEYS)out[k]=Math.round(((delta&&delta[k])||0)*rate);
 return out;
}
/*SLOT-END*/



function pub(u:any){
 return {id:u.username,leader:u.leader,sect:u.sect,faction:u.faction,guest:!!u.guest,npc:!!u.npc,
  lingshi:u.lingshi,disciples:u.disciples,power:u.power,fame:u.fame,
  policies:u.policies,decrees:activeDecrees(u,Date.now()),policySlots:policySlots(u),
  createdAt:u.createdAt,shield:!u.npc&&Date.now()-u.createdAt<SHIELD_MS,
  title:sectLevel(u.fame).title,levelBonusPct:sectLevel(u.fame).bonusPct,
  allies:u.allies||[],allyRequestsFrom:(u.allyRequests||[]).map((r:any)=>r.fromId)};
}
function pubMe(u:any){const now=Date.now();ensureGrind(u,now);ensureSlots(u);
 return {...pub(u),pending:u.pending,lastPolicyAt:u.lastPolicyAt,buildings:u.buildings||[],lastExploreAt:u.lastExploreAt||0,
 level:sectLevel(u.fame),allyRequests:u.allyRequests||[],lastAttackAt:u.lastAttackAt||0,
 stamina:staminaState(u,now),staminaRaw:u.stamina,materials:u.materials,equip:u.equip,equipPowerBonus:equipPowerBonus(u),
 talent:u.talent,battle:u.battle,quests:questList(u,now),
 chestClaimed:u.quests.chestClaimed,questDate:u.quests.date,lastDecreeAt:u.lastDecreeAt||0,slots:policySlots(u)};}
function send(code:number,obj:any){return new Response(JSON.stringify(obj),{status:code,headers:{...CORS,"Content-Type":"application/json"}})}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:CORS});
 const url=new URL(req.url);const path=url.pathname.replace(/^.*\/zongmen/,"")||"/api/state";
 const db=await loadDb();const seeded=seedNPCs(db);const cleaned=cleanupTestSects(db);let body:any={};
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
  ensureGrind(u,now);ensureSlots(u);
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
   if(me&&!me.npc){ensureGrind(me,Date.now());ensureSlots(me);}
   if(seeded||cleaned||(me&&!me.npc))await saveDb(db);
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
   const now=Date.now();ensureSlots(me);
   const policy=String(body.policy||"").trim();
   if(!policy||policy.length>POLICY_MAX)return send(400,{error:"政策要 1–"+POLICY_MAX+" 字"});
   const kind=body.kind==="decree"?"decree":"main";
   const slots=policySlots(me);
   if(kind==="decree"){
    if(activeDecrees(me,now).length>=MAX_DECREES)
     return send(400,{error:"臨時詔令已滿 "+MAX_DECREES+" 條，等到期或先廢止一條"});
    const dwait=DECREE_COOLDOWN_MS-(now-(me.lastDecreeAt||0));
    if(me.lastDecreeAt&&dwait>0)
     return send(400,{error:"詔令冷卻中，還剩 "+Math.ceil(dwait/1000)+" 秒"});
   }else{
    if(me.policies.length>=slots.total)
     return send(400,{error:"主政策已滿 "+slots.total+" 條（等級"+slots.levelSlots+"+建築"+slots.buildingSlots+"），先廢止一條"+
      (slots.nextTitle?"，或聲望再 "+slots.fameToNext+" 升「"+slots.nextTitle+"」+1位":"")+
      (slots.councilLevel<3?"，或議事堂蓋到3級+1位（目前"+slots.councilLevel+"級）":
       slots.councilLevel<5?"，或議事堂蓋到5級再+1位（目前"+slots.councilLevel+"級）":"")});
    const wait=effectiveCooldownMs(me)-(now-(me.lastPolicyAt||0));
    if(wait>0)return send(400,{error:"政策冷卻中，還剩 "+Math.ceil(wait/1000)+" 秒"});
   }
   let target=null;
   if(body.targetId){
    target=db.users[String(body.targetId)];
    if(!target||target===me)return send(400,{error:"找不到這個宗門"});
   }
   applyIncome(me,now); // 先結算舊政策/詔令收益（位序倍率不追溯改寫）
   const rate=kind==="decree"?DECREE_RATE:slotRateForIndex(me.policies.length);
   const ev=dailyEvent(now),evMatched=eventMatches(policy,ev);
   const boosted=eventBoostSelfDelta(clampDelta(body.self,"self"),evMatched);
   // 疊加順序：夾限 → 事件加倍（上限400）→ 位序/詔令倍率（正收益打折、代價不打折）
   const appliedSelf=applyDelta(me,scaleSelfDelta(boosted.delta,rate),false);
   let appliedTarget=null;
   if(target){
    if(!target.npc)applyIncome(target,now); // NPC 無被動收入
    const shield=!target.npc&&now-target.createdAt<SHIELD_MS; // NPC 無新手護盾
    appliedTarget=applyDelta(target,scaleTargetDelta(clampDelta(body.target,"target"),rate),shield);
    if(!target.npc){ // NPC 不收通知、不會反制
     target.pending.push(`📜 ${me.sect} 掌門 ${me.leader} 頒布「${policy}」，波及你的宗門`+
      (shield?"（新手護盾已減半負面效果）":"")+"。你可以頒布政策反制。");
     target.pending=target.pending.slice(-20);
    }
   }
   const yld=policyYield(boosted.delta,buildingEffects(me).policyYieldPct); // 存未打折收益，結算時依位序/詔令倍率
   if(kind==="decree"){
    me.decrees.push({text:policy,at:now,expiresAt:now+DECREE_MS,yield:yld,lastYieldAt:now,yieldAcc:{}});
    me.lastDecreeAt=now;
   }else{
    me.policies.push({text:policy,at:now,yield:yld,lastYieldAt:now,yieldAcc:{}});me.lastPolicyAt=now;
   }
   bumpQuest(me,"policy",now);
   const headline=String(body.headline||policy).slice(0,80);
   db.feed.unshift({headline,sect:me.sect,policy,at:now});
   db.feed=db.feed.slice(0,100);
   await saveDb(db);
   return send(200,{me:pubMe(me),appliedSelf,appliedTarget,yield:yld,kind,rate,
    targetSect:target?target.sect:null,
    event:{name:ev.name,icon:ev.icon,matched:evMatched,doubled:boosted.doubled}});
  }

  if(path==="/api/buildings"){
   const list=validateBuildings(body.buildings);
   if(!list)return send(400,{error:"建築圖紙不合規格（要恰好10樣、功能不重複太多），請重新生成"});
   const now=Date.now();applyIncome(me,now);ensureSlots(me);
   const aiCount=(me.buildings||[]).filter((b:any)=>b.kind!=="policySlots").length;
   if(body.regen){
    if(!aiCount)return send(400,{error:"還沒有建築圖紙，先免費生成一次"});
    if(me.lingshi<BUILDING_REGEN_COST)
     return send(400,{error:"靈石不足：重新生成需要 "+BUILDING_REGEN_COST+"，你只有 "+me.lingshi});
    me.lingshi-=BUILDING_REGEN_COST;
    me.buildings=[...(me.buildings||[]).filter((b:any)=>b.level>0),...list];
   }else{
    if(aiCount)return send(400,{error:"建築圖紙已生成，要換一批請用重新生成"});
    me.buildings=[...(me.buildings||[]).filter((b:any)=>b.kind==="policySlots"),...list];
   }
   ensureSlots(me);
   await saveDb(db);return send(200,{me:pubMe(me)});
  }
  if(path==="/api/build"){
   const now=Date.now();applyIncome(me,now);ensureSlots(me); // 先結算再扣錢，加成不追溯
   const b=(me.buildings||[])[+body.index];
   if(!b)return send(400,{error:"找不到這棟建築"});
   if(b.level>=BUILDING_MAX_LEVEL)return send(400,{error:"「"+b.name+"」已滿級"});
   const cost=buildCost(b);
   if(me.lingshi<cost)return send(400,{error:"靈石不足：需要 "+cost+"，你只有 "+me.lingshi});
   me.lingshi-=cost;b.level+=1;b.lastYieldAt=now;bumpQuest(me,"build",now);
   await saveDb(db);return send(200,{me:pubMe(me),building:b,cost});
  }
  if(path==="/api/explore"){
   const now=Date.now();
   const wait=EXPLORE_COOLDOWN_MS-(now-(me.lastExploreAt||0));
   if(me.lastExploreAt&&wait>0)
    return send(400,{error:"秘境冷卻中，還剩 "+Math.ceil(wait/60000)+" 分鐘"});
   applyIncome(me,now);ensureGrind(me,now);
   const applied=applyDelta(me,clampExplore(body.self),false);
   const drops:any={xuantie:1+Math.floor(Math.random()*2),lingmu:Math.floor(Math.random()*2),
    neidan:Math.random()<0.3?1:0,xuanjing:Math.random()<0.08?1:0};
   for(const k in drops)me.materials[k]+=drops[k];
   me.lastExploreAt=now;bumpQuest(me,"explore",now);
   const headline=String(body.headline||"秘境探險").slice(0,80);
   db.feed.unshift({headline,sect:me.sect,policy:"秘境探險",at:now});
   db.feed=db.feed.slice(0,100);
   await saveDb(db);return send(200,{me:pubMe(me),applied,drops});
  }
  if(path==="/api/repeal"){
   const now=Date.now();ensureSlots(me);applyIncome(me,now); // 先結算到現在，位序倍率不追溯
   const key=body.kind==="decree"?"decrees":"policies";
   const i=+body.index;
   if(!(i>=0&&i<me[key].length))return send(400,{error:"找不到這條"+(key==="decrees"?"詔令":"政策")});
   const removed=me[key].splice(i,1)[0];
   await saveDb(db);return send(200,{me:pubMe(me),removed});
  }
  if(path==="/api/ack"){me.pending=[];await saveDb(db);return send(200,{me:pubMe(me)});}
  if(path==="/api/chat"){
   const text=String(body.text||"").trim().slice(0,200);
   if(!text)return send(400,{error:"訊息不能空"});
   db.chat.push({who:me.leader,sect:me.sect,text,at:Date.now()});bumpQuest(me,"chat",Date.now());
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
   me.lastAttackAt=now;bumpQuest(me,"attack",now); // 先進冷卻：重送請求不能重複搶錢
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
    target.pending=target.pending.slice(-20);bumpQuest(me,"ally",now);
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
    db.feed=db.feed.slice(0,100);bumpQuest(me,"ally",now);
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
    bumpQuest(me,"ally",now);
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

  if(path==="/api/hunt-start"){
   const now=Date.now();applyIncome(me,now);
   const r:any=startHunt(me,now,Math.random);
   if(r.error)return send(400,{error:r.error});
   await saveDb(db);return send(200,{me:pubMe(me),battle:r.battle});
  }
  if(path==="/api/hunt-move"){
   const now=Date.now();
   const r:any=huntMove(me,String(body.move||""),Math.random,now);
   if(r.error)return send(400,{error:r.error});
   if(r.defeated){
    db.feed.unshift({headline:`🐗 ${me.sect} 討伐妖獸打到第 ${r.waves+1} 波敗退，獎勵減半領取。`,
     sect:me.sect,policy:"討伐妖獸",at:now});
    db.feed=db.feed.slice(0,100);
   }
   await saveDb(db);return send(200,{me:pubMe(me),result:r});
  }
  if(path==="/api/hunt-retreat"){
   const now=Date.now();
   const r:any=retreatHunt(me,now);
   if(r.error)return send(400,{error:r.error});
   if(r.waves>=5){
    db.feed.unshift({headline:`🐗 ${me.sect} 討伐妖獸連勝 ${r.waves} 波，全身而退領走獎勵靈石 ${r.got.lingshi}！`,
     sect:me.sect,policy:"討伐妖獸",at:now});
    db.feed=db.feed.slice(0,100);
   }
   await saveDb(db);return send(200,{me:pubMe(me),result:r});
  }
  if(path==="/api/quest-claim"){
   const now=Date.now();
   const r:any=claimQuest(me,String(body.id||""),now);
   if(r.error)return send(400,{error:r.error});
   await saveDb(db);return send(200,{me:pubMe(me),got:r.got,quest:r.quest});
  }
  if(path==="/api/quest-chest"){
   const now=Date.now();
   const r:any=claimChest(me,now);
   if(r.error)return send(400,{error:r.error});
   await saveDb(db);return send(200,{me:pubMe(me),got:r.got});
  }
  if(path==="/api/forge"){
   const now=Date.now();applyIncome(me,now);
   const r:any=forgeEquip(me,String(body.item||""),Math.random,now);
   if(r.error)return send(400,{error:r.error});
   await saveDb(db);return send(200,{me:pubMe(me),result:r});
  }
  if(path==="/api/recruit"){
   const now=Date.now();applyIncome(me,now);
   const r:any=recruitDisciples(me,Math.random,now);
   if(r.error)return send(400,{error:r.error});
   await saveDb(db);return send(200,{me:pubMe(me),result:r});
  }
  return send(404,{error:"unknown"});
 }catch(e){return send(500,{error:"伺服器錯誤"})}
});
