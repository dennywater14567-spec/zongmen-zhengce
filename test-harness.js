// 《宗門政策：掌門令》測試 harness — node test-harness.js
// 抽出前端 docs/index.html 的純引擎段實際執行斷言，並檢查後端數字一致、edge-parts 拼接。
const fs = require("fs");
const path = require("path");
const root = __dirname;
const html = fs.readFileSync(path.join(root, "docs/index.html"), "utf8");
const m = html.match(/\/\*ENGINE-START\*\/([\s\S]*?)\/\*ENGINE-END\*\//);
if (!m) { console.error("找不到引擎段"); process.exit(1); }
const engine = new Function(m[1] + `
 return {START,CAPS,FLOORS,KEYS,MAX_POLICIES,COOLDOWN_MS,POLICY_MAX,SHIELD_MS,NPC_SECTS,policyYield,applyPolicyYield,yieldText,
  newSect,clampDelta,applyToSect,passiveGain,applyIncome,policyGate,repealPolicy,
  parseAIJSON,validateAIResult,buildPrompt,makeTrialState,serializeTrial,parseTrial,countSects,
  BUILDING_KINDS,BUILDING_MAX_LEVEL,BUILDING_REGEN_COST,clampBuilding,validateBuildings,buildingEffects,
  effectiveCooldownMs,buildCost,tryBuild,applyBuildingYield,buildingEffectText,buildBuildingsPrompt,
  EXPLORE_COOLDOWN_MS,EXPLORE_CAPS,clampExplore,exploreGate,validateExploreResult,buildExplorePrompt};`)();
const E = engine;
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ FAIL: " + name); }
}
function eq(a, b, name) { ok(JSON.stringify(a) === JSON.stringify(b), name + ` (got ${JSON.stringify(a)})`); }
function throws(fn, name) { try { fn(); ok(false, name); } catch { ok(true, name); } }

console.log("== AI JSON 解析 ==");
const good = { headline: "天元劍宗高薪挖角，隔壁弟子連夜跳槽",
  story: "掌門一聲令下，雙倍靈石的告示貼滿山門，築基弟子聞風而動，隔壁宗門長老氣得吹鬍子瞪眼睛，連夜召開長老會商議對策，修仙界一時議論紛紛，正魔兩道都在看這場好戲如何收場。",
  self: { lingshi: -300, disciples: 12, power: 15, fame: 5 },
  target: { lingshi: 0, disciples: -10, power: -8, fame: -6 }, reaction: "欺人太甚！" };
eq(E.parseAIJSON("```json\n" + JSON.stringify(good) + "\n```"), good, "解析 code fence 包住的 JSON");
eq(E.parseAIJSON('{"a":1,"b":[1,2,],}'), { a: 1, b: [1, 2] }, "解析尾隨逗號");
eq(E.parseAIJSON("好的，這是裁定結果：" + JSON.stringify(good) + " 以上。"), good, "解析夾在散文中的 JSON");
throws(() => E.parseAIJSON("完全沒有 JSON"), "無 JSON 時丟錯");
eq(E.validateAIResult(good), good, "合法裁定通過驗證");
throws(() => E.validateAIResult({ ...good, story: good.story + " hello world" }), "故事夾英文被拒");
throws(() => E.validateAIResult({ ...good, story: "太短" }), "故事太短被拒");
throws(() => E.validateAIResult({ headline: "x", story: good.story }), "缺 self 數值被拒");
throws(() => E.validateAIResult({ ...good, self: { lingshi: 1300, disciples: 70, power: 110, fame: 30 } }),
  "AI 回總數（靈石1300）被拒、觸發重試");
throws(() => E.validateAIResult({ ...good, target: { lingshi: 7800, disciples: 785, power: 880, fame: 480 } }),
  "對方回總數被拒、觸發重試");

console.log("== 數值夾限（雙向）==");
eq(E.clampDelta({ lingshi: 99999, disciples: 999, power: 999, fame: 999 }, "self"),
   { lingshi: 400, disciples: 30, power: 40, fame: 30 }, "自己正向上限");
eq(E.clampDelta({ lingshi: -99999, disciples: -999, power: -999, fame: -999 }, "self"),
   { lingshi: -250, disciples: -10, power: -15, fame: -15 }, "自己負向下限（已調低受挫）");
eq(E.clampDelta({ lingshi: 9999, disciples: 999, power: 999, fame: 999 }, "target"),
   { lingshi: 200, disciples: 15, power: 20, fame: 20 }, "對方正向上限");
eq(E.clampDelta({ lingshi: -9999, disciples: -999, power: -999, fame: -999 }, "target"),
   { lingshi: -120, disciples: -8, power: -12, fame: -12 }, "對方負向下限（已調低受挫）");
eq(E.clampDelta({ lingshi: "abc", disciples: 3.6 }, "self"),
   { lingshi: 0, disciples: 4, power: 0, fame: 0 }, "非數字歸零、小數四捨五入");
eq(E.clampDelta(null, "target"), { lingshi: 0, disciples: 0, power: 0, fame: 0 }, "null delta 全零");

console.log("== 套用與下限 ==");
const base = { lingshi: 100, disciples: 8, power: 15, fame: 5 };
let r = E.applyToSect(base, { lingshi: -400, disciples: -20, power: -30, fame: -30 }, false);
eq([r.sect.lingshi, r.sect.disciples, r.sect.power, r.sect.fame], [0, 5, 10, -25],
   "下限：靈石>=0、弟子>=5、戰力>=10、聲望可負");
eq(r.applied, { lingshi: -100, disciples: -3, power: -5, fame: -30 }, "applied 回報實際變化量");
ok(base.lingshi === 100, "applyToSect 不改原物件（純函數）");

console.log("== 新手護盾 ==");
r = E.applyToSect({ lingshi: 1000, disciples: 50, power: 100, fame: 0 },
                  { lingshi: -120, disciples: -8, power: -12, fame: -12 }, true);
eq(r.applied, { lingshi: -60, disciples: -4, power: -6, fame: -6 }, "護盾使負面效果減半");
r = E.applyToSect({ lingshi: 1000, disciples: 50, power: 100, fame: 0 },
                  { lingshi: 200, disciples: 15, power: 20, fame: 20 }, true);
eq(r.applied, { lingshi: 200, disciples: 15, power: 20, fame: 20 }, "護盾不減正面效果");

console.log("== 政策上限 / 廢止 / 冷卻 ==");
const now = 1700000000000;
let me = E.newSect("歸義真人", "天元劍宗", "正道", now);
eq([me.lingshi, me.disciples, me.power, me.fame], [1000, 50, 100, 0], "開局數字 1000/50/100/0");
ok(E.policyGate(me, now).ok, "開局可頒布政策");
me.policies = [{ text: "一", at: now }, { text: "二", at: now }, { text: "三", at: now }];
ok(!E.policyGate(me, now).ok, "3 條政策達上限被擋");
const rep = E.repealPolicy(me, 1);
ok(rep && rep.removed.text === "二" && rep.me.policies.length === 2, "廢止移除指定政策");
ok(E.policyGate(rep.me, now).ok, "廢止後空出名額可再頒布");
ok(E.repealPolicy(me, 9) === null, "廢止不存在的索引回 null");
me = { ...me, policies: [], lastPolicyAt: now };
const gate = E.policyGate(me, now + 10000);
ok(!gate.ok && gate.waitSec === 20, "冷卻中被擋（剩 20 秒）");
ok(E.policyGate(me, now + 30000).ok, "30 秒冷卻結束可頒布");

console.log("== 被動收入 ==");
eq(E.passiveGain(now, now + 3600000).gain, 60, "1 小時 +60 靈石");
eq(E.passiveGain(now, now + 1800000).gain, 30, "30 分鐘 +30 靈石");
eq(E.passiveGain(now, now + 100 * 3600000).gain, 4320, "超過 72 小時封頂 4320");
eq(E.passiveGain(now, now).gain, 0, "無時間流逝無收入");
const inc = E.applyIncome({ ...E.newSect("甲", "乙宗", "中立", now) }, now + 5 * 3600000);
ok(inc.gain === 300 && inc.sect.lingshi === 1300, "applyIncome 套用到宗門");

console.log("== 政策持續收益 ==");
eq(E.policyYield({lingshi:300,disciples:0,power:0,fame:0}).lingshi, 90, "賺錢政策 +300 → 每小時 +90 靈石");
eq(E.policyYield({lingshi:-200,disciples:10,power:30,fame:20}),
   {lingshi:45,disciples:1,power:2,fame:1}, "投資型（九天玄爐）先扣錢、之後每小時回收");
eq(E.policyYield({lingshi:-100,disciples:-5,power:-5,fame:-5}).lingshi, 0, "純受挫政策無收益");
eq(E.policyYield({lingshi:400,disciples:30,power:40,fame:30}).lingshi, 120, "靈石收益封頂 120/小時");
let ys = { ...E.newSect("夜袍客", "天工門", "中立", now),
  policies: [{ text: "九天玄爐", at: now, yield: E.policyYield({lingshi:-200,disciples:10,power:30,fame:20}), lastYieldAt: now, yieldAcc: {} }] };
let yg = E.applyPolicyYield(ys, now + 10 * 3600000);
eq([yg.lingshi, yg.disciples, yg.power, yg.fame], [450, 10, 20, 10], "10 小時收益結算");
eq(ys.lingshi, 1450, "收益入帳");
yg = E.applyPolicyYield(ys, now + 200 * 3600000);
eq(yg.lingshi, 3240, "收益最多累積 72 小時（45x72）");
let old = { ...E.newSect("夜袍客", "天工門", "中立", now), policies: [{ text: "舊政策", at: now - 86400000 }] };
yg = E.applyPolicyYield(old, now);
eq([yg.lingshi, old.policies[0].yield.lingshi], [0, 36], "舊政策補 +36/小時、不追溯");
yg = E.applyPolicyYield(old, now + 3600000);
eq(yg.lingshi, 36, "舊政策 1 小時後 +36");
ok(E.yieldText({lingshi:15,disciples:1,power:2,fame:1}).includes("每小時"), "yieldText 顯示每小時收益");


console.log("== 宗門建設 ==");
const kinds10 = ["lingshiYield","passiveBonus","disciplesYield","powerYield","fameYield",
                 "policyYieldPct","cooldownCut","lingshiYield","powerYield","fameYield"];
const mkBuildings = () => kinds10.map((kind,i)=>({name:"建築"+["甲","乙","丙","丁","戊","己","庚","辛","壬","癸"][i],
  desc:"符合宗門風格的建築",kind,value:99999,cost:99999}));
const blist = E.validateBuildings({buildings:mkBuildings()});
ok(blist.length===10 && blist.every(b=>b.level===0), "AI 生成恰好10樣建築");
eq(blist[0].value, 60, "靈石收益數值夾限到上限60");
eq(blist[0].cost, 2000, "造價夾限到上限2000");
eq(E.clampBuilding({name:"小亭",desc:"歇腳",kind:"fameYield",value:0,cost:1}).cost, 300, "造價夾限到下限300");
ok(E.clampBuilding({name:"怪屋",desc:"x",kind:"flyToMoon",value:5,cost:500})===null, "非法功能種類被拒");
throws(()=>E.validateBuildings({buildings:mkBuildings().slice(0,9)}), "少於10樣被拒");
throws(()=>E.validateBuildings({buildings:mkBuildings().map(b=>({...b,kind:"lingshiYield"}))}),
  "同功能超過2樣被拒");
throws(()=>E.validateBuildings({buildings:mkBuildings().map((b,i)=>i?b:{...b,name:"hello world"})}),
  "建築夾英文被拒");
let bs = {...E.newSect("夜袍客","天工門","中立",now), buildings:E.validateBuildings({buildings:mkBuildings()})};
bs.buildings[0].cost=500; bs.buildings[6].cost=300;
let br = E.tryBuild(bs, 0, now);
ok(!br.error && br.sect.lingshi===500 && br.building.level===1, "建造扣錢並升到1級");
eq(E.buildCost(br.building), 900, "升級費用約1.8倍");
br = E.tryBuild(br.sect, 0, now);
ok(!!br.error && br.error.includes("靈石不足"), "靈石不足擋下並給中文提示");
let rich = {...bs, lingshi:100000, buildings:E.validateBuildings({buildings:mkBuildings()})};
rich.buildings[0].cost=300;
for(let i=0;i<5;i++) rich=E.tryBuild(rich,0,now).sect;
eq(rich.buildings[0].level, 5, "建築最高5級");
ok(!!E.tryBuild(rich,0,now).error, "滿級不能再升級");
eq(E.buildingEffects(rich).lingshiYield, 300, "建築效果每級疊加（60x5）");
const bg = E.applyBuildingYield(rich, now+10*3600000);
eq(bg.lingshi, 3000, "建築收益10小時結算");
eq(E.applyBuildingYield(rich, now+200*3600000).lingshi, 21600, "建築收益最多累積72小時");
// 冷卻縮短與下限
let cdSect = {...E.newSect("甲","乙宗","魔道",now), lastPolicyAt:now,
  buildings:[{name:"魂幡塔",desc:"陰森",kind:"cooldownCut",value:6,cost:1000,level:5,lastYieldAt:now,yieldAcc:{}}]};
eq(E.effectiveCooldownMs(cdSect), 10000, "冷卻縮短下限10秒");
ok(E.policyGate(cdSect, now+10000).ok && !E.policyGate(cdSect, now+5000).ok,
   "policyGate 套用建築冷卻縮短");
eq(E.policyYield({lingshi:300,disciples:0,power:0,fame:0},25).lingshi, 113,
   "政策收益加成%套用到 policyYield（90x1.25）");
// 被動收入加成
let pb = {...E.newSect("甲","乙宗","中立",now),
  buildings:[{name:"靈田",desc:"種靈米",kind:"passiveBonus",value:50,cost:1000,level:2,lastYieldAt:now,yieldAcc:{}}]};
eq(E.applyIncome(pb, now+3600000).gain, 160, "被動收入加成生效（60+100）");
const bprompt = E.buildBuildingsPrompt({...E.newSect("夜袍客","仙魔宗","魔道",now),
  policies:[{text:"煉魂幡收魂",at:now}]});
ok(bprompt.includes("魔道") && bprompt.includes("血池") && bprompt.includes("嚴禁正氣凜然的煉丹堂"),
   "建築 prompt 明寫陣營風格與荒謬搭配禁例");
ok(bprompt.includes("恰好10樣") && bprompt.includes("lingshiYield") && bprompt.includes("cooldownCut"),
   "建築 prompt 含10樣與固定功能清單");
ok(E.buildingEffectText(blist[0]).includes("靈石收益"), "建築效果文字");

console.log("== 秘境探險 ==");
eq(E.clampExplore({lingshi:9999,disciples:999,power:999,fame:999}),
   {lingshi:300,disciples:15,power:30,fame:20}, "秘境正向夾限");
eq(E.clampExplore({lingshi:-9999,disciples:-999,power:-999,fame:-999}),
   {lingshi:-100,disciples:-5,power:-10,fame:-10}, "秘境負向夾限");
let ex = {...E.newSect("夜袍客","天工門","中立",now)};
ok(E.exploreGate(ex, now).ok, "未探險過可出發");
ex.lastExploreAt = now;
ok(!E.exploreGate(ex, now+1800000).ok && E.exploreGate(ex, now+1800000).waitSec===1800,
   "秘境冷卻1小時顯示剩餘");
ok(E.exploreGate(ex, now+3600000).ok, "1小時後可再探秘境");
const exGood = {headline:"天工門弟子秘境尋得上古機關圖紙",
  story:"弟子們深入機關遺跡，傀儡守衛層層攔阻，夜袍客親自破解九宮機關鎖，石門之後靈石堆積如山，更有上古工坊圖紙與投靠的散修機關師，滿載而歸，修仙界為之側目。",
  self:{lingshi:250,disciples:8,power:20,fame:10}};
eq(E.validateExploreResult(exGood), exGood, "合法探險結果通過驗證");
throws(()=>E.validateExploreResult({...exGood,self:{lingshi:5000,disciples:0,power:0,fame:0}}),
  "探險數值像總數被拒");
const exprompt = E.buildExplorePrompt(ex);
ok(exprompt.includes("秘境") && exprompt.includes("八成") && exprompt.includes("即使受挫也要給部分收穫"),
   "秘境 prompt 含八成收穫與受挫給部分收穫");

console.log("== 試玩存檔 round-trip ==");
const st = E.makeTrialState(E.newSect("歸義真人", "天元劍宗", "魔道", now), now);
st.me.policies.push({ text: "與魔道通商", at: now });
st.feed.unshift({ headline: "大事", sect: "天元劍宗", policy: "與魔道通商", at: now });
st.npcs[0].disciples -= 10;
const back = E.parseTrial(E.serializeTrial(st));
eq(back, st, "序列化→解析完全一致");
ok(back.npcs.length === 13, "13 個 NPC 宗門");
const factions = back.npcs.reduce((a, s) => (a[s.faction] = (a[s.faction] || 0) + 1, a), {});
eq(factions, { "正道": 5, "魔道": 5, "中立": 3 }, "正道五宗、魔道五宗、中立三家");
ok(back.npcs.every(s => s.npc === true), "NPC 全部標記 npc:true");
throws(() => E.parseTrial('{"foo":1}'), "損壞存檔丟錯");

console.log("== Prompt 內容 ==");
const prompt = E.buildPrompt(st.me, st.npcs[0], st.npcs.slice(1), st.feed, "高薪挖角玄天宗弟子");
ok(prompt.includes("高薪挖角玄天宗弟子"), "prompt 含政策原文");
ok(prompt.includes("玄天宗") && prompt.includes("天元劍宗"), "prompt 含自己與對方宗門");
ok(prompt.includes("繁體中文") && prompt.includes("受挫"), "prompt 含繁體與受挫規則");
ok(prompt.includes("約八成應該成功") && prompt.includes("收益明顯大於代價"), "prompt 要求合理政策約八成成功、收益大於代價");
ok(prompt.includes("即使受挫，也要給部分收穫"), "prompt 要求受挫也給部分收穫");
ok(prompt.includes("負二百五十到正四百") && prompt.includes("負一百二十到正二百"), "prompt 含新數值範圍");
ok(prompt.includes("與魔道通商"), "prompt 含現行政策");
const promptAll = E.buildPrompt(st.me, null, st.npcs, [], "開山門廣收凡人弟子");
ok(promptAll.includes("全修仙界") && promptAll.includes('"target":null'), "全修仙界時 target 為 null");

console.log("== 後端一致性 / 檔案 ==");
const ts = fs.readFileSync(path.join(root, "supabase/functions/zongmen/index.ts"), "utf8");
for (const s of ["lingshi:[-250,400]", "disciples:[-10,30]", "power:[-15,40]", "fame:[-15,30]",
                 "lingshi:[-120,200]", "disciples:[-8,15]", "power:[-12,20]", "fame:[-12,20]",
                 "u.lingshi+=rate*72", "elapsed/3600000*rate",
                 "MAX_POLICIES=3", "COOLDOWN_MS=30000", "POLICY_MAX=80", "SHIELD_MS=86400000",
                 "lingshi:1000,disciples:50,power:100,fame:0", "zongmen_store"])
  ok(ts.includes(s), "後端含 " + s);
for (const ep of ["/api/guest", "/api/register", "/api/login", "/api/claim",
                  "/api/state", "/api/policy", "/api/repeal", "/api/chat",
                  "/api/buildings", "/api/build", "/api/explore"])
  ok(ts.includes(ep), "後端有端點 " + ep);
const parts = [1, 2, 3, 4, 5, 6].map(i => fs.readFileSync(path.join(root, `edge-parts/part${i}.txt`), "utf8"));
ok(parts.join("") === ts, "edge-parts 六段拼接 == index.ts");
parts.forEach((p, i) => ok(p.split("\n").length - 1 < 70, `part${i + 1} 少於 70 行`));
const sql = fs.readFileSync(path.join(root, "supabase.sql"), "utf8");
ok(sql.includes("zongmen_store") && sql.includes("service_role"), "supabase.sql 建表 + service_role 授權");
const cfg = fs.readFileSync(path.join(root, "docs/config.js"), "utf8");
ok(cfg.includes('functions/v1/zongmen'), "config.js 已接線上後端（API_BASE 指向 zongmen 函數）");
ok(html.includes("試玩版") && html.includes("NPC"), "前端標明試玩版/NPC");
ok(!/本地代班|fallback.*裁定|templateAdjudicat/.test(html.replace("絕不用本地模板代班", "")),
   "前端無本地代班裁定");

console.log("== 線上版 NPC 保留 ==");
// 抽出後端 NPC 種子段實際執行（剝除 TS 型別標註）
const seedSrc = ts.match(/\/\*NPC-SEED-START\*\/([\s\S]*?)\/\*NPC-SEED-END\*\//);
ok(!!seedSrc, "後端有 NPC 種子段");
const backend = new Function(seedSrc[1].replace(/:any/g, "") +
  " return {NPC_SECTS,isNPCSectName,seedNPCs};")();
const db1 = { users: {}, sessions: {}, chat: [], feed: [] };
ok(backend.seedNPCs(db1) === true, "首次載入種入 NPC（有變更）");
const npcList = Object.values(db1.users);
ok(npcList.length === 13 && npcList.every(u => u.npc === true), "種入 13 家且全部 npc:true");
eq(npcList.map(u => u.sect).sort(),
   ["仙丹宗","天陣宗","天蠱宗","屍傀宗","御獸宗","文墨書院","百花谷","神器宗","玄天宗","血煞門","金剛寺","陰魂宗","魅影門"].sort(),
   "13 家正是修仙百科正五魔五中立三");
ok(npcList.every(u => !u.pass && !u.salt), "NPC 無帳號密碼，不能登入冒充");
db1.users["npc:玄天宗"].disciples -= 8; // 模擬已被政策波及
ok(backend.seedNPCs(db1) === false, "重複載入冪等（無變更）");
ok(Object.keys(db1.users).length === 13 && db1.users["npc:玄天宗"].disciples === 792,
   "冪等：不重複建立、不重置已波及的數值");
ok(backend.isNPCSectName("玄天宗") && backend.isNPCSectName(" 仙丹宗 "),
   "NPC 宗門名被辨識（含空白）");
ok(!backend.isNPCSectName("天元劍宗") && !backend.isNPCSectName("玄天宗分宗"),
   "一般宗門名不被誤擋");
ok(ts.includes("是 NPC 宗門的名字，不能冒充"), "後端拒絕冒充 NPC 名並給中文錯誤");
ok((ts.match(/checkSectName\(\)/g) || []).length >= 3, "guest/register 都檢查 NPC 名衝突");
// NPC 可被針對：同一組 target 夾限套用到 NPC 數值
const npcTarget = { ...db1.users["npc:玄天宗"] };
const hit = E.applyToSect(npcTarget,
  E.clampDelta({ lingshi: -9999, disciples: -999, power: -999, fame: -999 }, "target"), false);
eq(hit.applied, { lingshi: -120, disciples: -8, power: -12, fame: -12 },
   "NPC 被針對時套用 target 夾限（無護盾減半）");
ok(ts.includes("if(!target.npc)applyIncome") && ts.includes("shield=!target.npc"),
   "後端：NPC 無被動收入、無新手護盾");
ok(ts.includes("if(!target.npc){ // NPC 不收通知"), "後端：NPC 不收 pending 通知");
ok(ts.includes("!me||me.npc"), "後端：NPC 不能當登入玩家行動");
ok(ts.includes("realPlayers:all.filter((u:any)=>!u.npc).length"),
   "後端真人數排除 NPC");
eq(E.countSects([...npcList, { sect: "天元劍宗" }, { sect: "歸義宗", npc: false }]),
   { real: 2, npc: 13 }, "前端 countSects 真人數排除 NPC");
eq(E.countSects(npcList), { real: 0, npc: 13 }, "只有 NPC 時真人數為 0");
ok(html.includes("真人玩家 ${countSects(allSects()).real} 家 · NPC 宗門"),
   "前端線上版顯示真人/NPC 家數");
ok(html.includes("s.npc?'<span class=\"tag npc\">NPC</span>'"),
   "前端宗門榜標示 NPC");
ok(html.includes('${s.npc?"，NPC":ONLINE?"，真人掌門 "'),
   "前端政策對象選單標示 NPC");
ok(html.includes("標 NPC 的是電腦宗門"), "前端說明 NPC 不冒充真人");
console.log("== 建設/秘境後端一致性 ==");
for (const s of ["BUILDING_KINDS","lingshiYield:{min:10,max:60}","passiveBonus:{min:10,max:50}",
                 "disciplesYield:{min:1,max:3}","powerYield:{min:1,max:4}","fameYield:{min:1,max:3}",
                 "policyYieldPct:{min:5,max:25}","cooldownCut:{min:2,max:6}",
                 "BUILDING_MAX_LEVEL=5","BUILDING_REGEN_COST=500","Math.pow(1.8,b.level)",
                 "Math.max(10000,COOLDOWN_MS","EXPLORE_COOLDOWN_MS=3600000",
                 "EXPLORE_CAPS","lingshi:[-100,300]","disciples:[-5,15]","power:[-10,30]","fame:[-10,20]",
                 "靈石不足","已滿級","秘境冷卻中","filter((b:any)=>b.level>0)"])
  ok(ts.includes(s), "後端含 " + s);
ok(html.includes("宗門建設") && html.includes("秘境探險") && html.includes("請 AI 設計 10 樣宗門建築"),
   "前端有建設區與秘境區");
ok(html.includes("buildBuildingsPrompt") && html.includes("嚴禁正氣凜然的煉丹堂"),
   "前端建築 prompt 含荒謬搭配禁例");

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
