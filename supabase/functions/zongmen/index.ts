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
 for(const p of u.policies||[]){
  if(!p.yield){p.yield={lingshi:36,disciples:0,power:0,fame:0};p.yieldV2=true;p.lastYieldAt=now;p.yieldAcc={};continue;}
  if(!p.lastYieldAt){p.lastYieldAt=now;continue;}
  if(p.yield&&p.yield.lingshi===12&&!p.yieldV2){p.yield.lingshi=36;p.yieldV2=true;} // 舊收益自動變3倍
  const hours=Math.min(72,(now-p.lastYieldAt)/3600000); // 最多累積 72 小時
  if(hours<=0)continue;
  p.yieldAcc=p.yieldAcc||{};
  for(const k of KEYS){
   p.yieldAcc[k]=(p.yieldAcc[k]||0)+hours*(p.yield[k]||0);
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
function pub(u:any){
 return {id:u.username,leader:u.leader,sect:u.sect,faction:u.faction,guest:!!u.guest,npc:!!u.npc,
  lingshi:u.lingshi,disciples:u.disciples,power:u.power,fame:u.fame,
  policies:u.policies,createdAt:u.createdAt,shield:!u.npc&&Date.now()-u.createdAt<SHIELD_MS};
}
function pubMe(u:any){return {...pub(u),pending:u.pending,lastPolicyAt:u.lastPolicyAt,buildings:u.buildings||[],lastExploreAt:u.lastExploreAt||0};}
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
   buildings:[],createdAt:now,lastPolicyAt:0,lastIncomeAt:now,lastExploreAt:0};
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
    feed:db.feed.slice(0,50),chat:db.chat.slice(-60)});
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
   const appliedSelf=applyDelta(me,clampDelta(body.self,"self"),false);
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
    targetSect:target?target.sect:null});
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
  return send(404,{error:"unknown"});
 }catch(e){return send(500,{error:"伺服器錯誤"})}
});
