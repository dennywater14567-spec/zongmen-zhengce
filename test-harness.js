// 《宗門政策：掌門令》測試 harness — node test-harness.js
// 抽出前端 docs/index.html 的純引擎段實際執行斷言，並檢查後端數字一致、edge-parts 拼接。
const fs = require("fs");
const path = require("path");
const root = __dirname;
const html = fs.readFileSync(path.join(root, "docs/index.html"), "utf8");
const m = html.match(/\/\*ENGINE-START\*\/([\s\S]*?)\/\*ENGINE-END\*\//);
if (!m) { console.error("找不到引擎段"); process.exit(1); }
const engine = new Function(m[1] + `
 return {START,CAPS,FLOORS,KEYS,COOLDOWN_MS,POLICY_MAX,SHIELD_MS,NPC_SECTS,policyYield,applyPolicyYield,yieldText,
  newSect,clampDelta,applyToSect,passiveGain,applyIncome,policyGate,repealPolicy,
  parseAIJSON,validateAIResult,buildPrompt,makeTrialState,serializeTrial,parseTrial,countSects,
  BUILDING_KINDS,BUILDING_MAX_LEVEL,BUILDING_REGEN_COST,clampBuilding,validateBuildings,buildingEffects,
  effectiveCooldownMs,buildCost,tryBuild,applyBuildingYield,buildingEffectText,buildBuildingsPrompt,
  EXPLORE_COOLDOWN_MS,EXPLORE_CAPS,clampExplore,exploreGate,validateExploreResult,buildExplorePrompt,
  LEVELS,sectLevel,policyLingshiRate,hourlyLingshi,WORLD_EVENTS,taipeiDateStr,dailyEvent,
  eventMatches,eventBoostSelfDelta,ATTACK_COOLDOWN_MS,ALLY_NPC_FAME,attackChance,resolveAttack,
  attackGate,allyGate,STAMINA_MAX,HUNT_COST,MATERIALS,EQUIP_ITEMS,equipBonusAt,equipPowerBonus,forgeCost,
  talentFromDisciples,syncTalent,ensureGrind,staminaState,monsterForWave,playerBattleStats,startHunt,huntMove,
  retreatHunt,dailyQuests,bumpQuest,questList,claimQuest,claimChest,forgeEquip,recruitDisciples,rewardText,
  RECRUIT_COST,QUEST_CHEST,BASE_POLICY_SLOTS,MAX_DECREES,DECREE_MS,DECREE_RATE,slotRateForIndex,councilBuilding,councilSlots,policySlots,ensureSlots,activeDecrees,scaleSelfDelta,scaleTargetDelta,effectiveYieldText};`)();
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
                 "BASE_POLICY_SLOTS=3", "MAX_DECREES=2", "DECREE_RATE=0.5", "COOLDOWN_MS=30000", "POLICY_MAX=80", "SHIELD_MS=86400000",
                 "lingshi:1000,disciples:50,power:100,fame:0", "zongmen_store"])
  ok(ts.includes(s), "後端含 " + s);
for (const ep of ["/api/guest", "/api/register", "/api/login", "/api/claim",
                  "/api/state", "/api/policy", "/api/repeal", "/api/chat",
                  "/api/buildings", "/api/build", "/api/explore",
                  "/api/attack", "/api/ally", "/api/ally-respond"])
  ok(ts.includes(ep), "後端有端點 " + ep);
const partFiles = fs.readdirSync(path.join(root, "edge-parts"))
  .filter(f => /^part\d+\.txt$/.test(f))
  .sort((a, b) => parseInt(a.slice(4)) - parseInt(b.slice(4)));
const parts = partFiles.map(f => fs.readFileSync(path.join(root, "edge-parts", f), "utf8"));
ok(parts.join("") === ts, `edge-parts ${parts.length} 段拼接 == index.ts`);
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


console.log("== 宗門等級與稱號 ==");
eq(E.sectLevel(0).title, "無名小宗", "聲望0=無名小宗");
eq(E.sectLevel(199).title, "無名小宗", "聲望199未升級");
eq([E.sectLevel(200).title, E.sectLevel(200).bonusPct], ["地方名門", 10], "聲望200=地方名門+10%");
eq([E.sectLevel(258).title, E.sectLevel(258).bonusPct, E.sectLevel(258).fameToNext],
   ["地方名門", 10, 242], "天工門聲望258=地方名門+10%、距一方霸主242");
eq([E.sectLevel(500).title, E.sectLevel(500).bonusPct], ["一方霸主", 20], "聲望500=一方霸主+20%");
eq([E.sectLevel(1000).title, E.sectLevel(1000).bonusPct], ["修仙界巨擘", 30], "聲望1000=巨擘+30%");
eq([E.sectLevel(2000).title, E.sectLevel(2000).bonusPct, E.sectLevel(2000).nextTitle],
   ["仙朝", 40, null], "聲望2000=仙朝+40%最高級");
eq(E.sectLevel(-50).title, "無名小宗", "負聲望不壞");
eq(E.sectLevel(undefined).bonusPct, 0, "舊資料無聲望不壞");
// 等級加成真的進結算：同政策、聲望258比聲望0多10%
const lvBase = fame => ({ ...E.newSect("夜袍客", "天工門", "中立", now), fame,
  policies: [{ text: "收租", at: now, yield: { lingshi: 120, disciples: 0, power: 0, fame: 0 }, lastYieldAt: now, yieldAcc: {} }] });
const lv0 = lvBase(0), lv258 = lvBase(258);
eq(E.applyPolicyYield(lv0, now + 10 * 3600000).lingshi, 1200, "無名小宗10小時政策收益1200");
eq(E.applyPolicyYield(lv258, now + 10 * 3600000).lingshi, 1320, "地方名門10小時政策收益1320（+10%真的入帳）");
eq(E.hourlyLingshi({ ...lvBase(258), policies: [
  { yield: { lingshi: 120 } }, { yield: { lingshi: 90 } }, { yield: { lingshi: 60 } }] }),
  357, "天工門總收益顯示含等級加成：60+(120+90+60)x1.1=357/時");
eq(E.hourlyLingshi(lvBase(0)), 180, "無等級加成總收益60+120=180/時");

console.log("== 每日世界事件 ==");
ok(E.WORLD_EVENTS.length >= 8, "至少8種事件");
const evNames = new Set();
for (let i = 0; i < 8; i++) evNames.add(E.dailyEvent(now + i * 86400000).name);
eq(evNames.size, 8, "連續8天輪替8種不同事件");
eq(E.dailyEvent(now).name, E.dailyEvent(now + 8 * 86400000).name, "8天後回到同一事件");
// 台北日期邊界：UTC 2026-12-20 16:30 = 台北 12-21 00:30
eq(E.taipeiDateStr(Date.UTC(2026, 11, 20, 16, 30)), "2026-12-21", "台北日期跨日正確");
eq(E.taipeiDateStr(Date.UTC(2026, 11, 20, 15, 30)), "2026-12-20", "台北日期未跨日正確");
ok(E.dailyEvent(Date.UTC(2026, 11, 20, 4, 0)).date === "2026-12-20", "事件帶台北日期");
const shopEv = E.WORLD_EVENTS.find(e => e.name === "商隊雲集");
ok(E.eventMatches("飛劍快遞與傳訊玉簡收取運費", shopEv), "商隊雲集命中快遞收費政策");
ok(E.eventMatches("機關傀儡包月租賃收租金", shopEv), "商隊雲集命中租賃政策");
ok(!E.eventMatches("閉關鎖宗苦修三年", shopEv), "不相關政策不命中");
for (const ev of E.WORLD_EVENTS)
  ok(ev.keywords.length >= 4 && ev.hint && ev.desc, "事件「" + ev.name + "」有關鍵字/提示/說明");
// 加倍真的生效且受上限夾限
eq(E.eventBoostSelfDelta({ lingshi: 100, disciples: 5 }, true).delta.lingshi, 200, "命中事件即時靈石加倍100→200");
eq(E.eventBoostSelfDelta({ lingshi: 300 }, true).delta.lingshi, 400, "加倍受既有上限400夾限");
eq(E.eventBoostSelfDelta({ lingshi: 400 }, true).doubled, false, "已達上限時明說沒加倍到");
eq(E.eventBoostSelfDelta({ lingshi: -200 }, true).delta.lingshi, -200, "花錢不加倍（成本不翻倍）");
eq(E.eventBoostSelfDelta({ lingshi: 100 }, false).delta.lingshi, 100, "未命中收益正常");
// 每小時收益也加倍：命中後 yield 由加倍後數字換算
eq(E.policyYield(E.eventBoostSelfDelta({ lingshi: 100 }, true).delta).lingshi, 60,
   "命中事件每小時收益加倍30→60");
eq(E.policyYield({ lingshi: 100 }).lingshi, 30, "未命中每小時收益30");

console.log("== 攻打判定 ==");
const pct = (a, d) => Math.round(E.attackChance(a, d) * 100);
ok(Math.abs(pct(326, 550) - 30) <= 2, `戰力326打仙丹宗550勝率約三成（實際${pct(326, 550)}%）`);
ok(pct(326, 100) >= 80, `戰力326打弱宗門100勝率八成以上（實際${pct(326, 100)}%）`);
eq(pct(500, 500), 50, "同戰力五五開");
ok(pct(100, 900) >= 5 && pct(900, 100) <= 95, "勝率夾在5%~95%，弱者有機會、強者不必勝");
// 勝率曲線模擬：326打550 跑20000場
let wins = 0; for (let i = 0; i < 20000; i++) if (E.resolveAttack({ power: 326, disciples: 194 }, { power: 550, lingshi: 11000 }, Math.random()).win) wins++;
ok(wins / 20000 > 0.27 && wins / 20000 < 0.33, `模擬20000場勝率約三成（實際${(wins / 200).toFixed(1)}%）`);
let rWin = E.resolveAttack({ power: 900, disciples: 100 }, { power: 100, lingshi: 11000 }, 0.01);
eq([rWin.win, rWin.loot], [true, 500], "贏：搶10%但上限500");
rWin = E.resolveAttack({ power: 900, disciples: 100 }, { power: 100, lingshi: 3000 }, 0.01);
eq(rWin.loot, 300, "贏：搶對方10%靈石");
rWin = E.resolveAttack({ power: 900, disciples: 100 }, { power: 100, lingshi: 0 }, 0.01);
eq(rWin.loot, 0, "對方沒錢搶0，不變負數");
const rLose = E.resolveAttack({ power: 100, disciples: 194 }, { power: 900, lingshi: 5000 }, 0.99);
eq([rLose.win, rLose.disciplesLost], [false, 10], "輸：折損約5%弟子（194→10）");
eq(E.resolveAttack({ power: 100, disciples: 1000 }, { power: 900, lingshi: 0 }, 0.99).disciplesLost, 20,
   "折損上限20");
eq(E.resolveAttack({ power: 100, disciples: 8 }, { power: 900, lingshi: 0 }, 0.99).disciplesLost, 2,
   "折損下限2且不打到歸零（8弟子剩6）");
eq(E.resolveAttack({ power: 100, disciples: 5 }, { power: 900, lingshi: 0 }, 0.99).disciplesLost, 0,
   "弟子已是下限5時不再折損");

console.log("== 攻打/結盟擋下規則 ==");
const atkMe = { id: "me1", sect: "天工門", fame: 258, power: 326, allies: ["npc:文墨書院"], lastAttackAt: 0 };
const npcT = { id: "npc:仙丹宗", sect: "仙丹宗", npc: true, power: 550, createdAt: 0 };
ok(E.attackGate(atkMe, npcT, now).ok, "可攻打NPC（無護盾）");
ok(!E.attackGate(atkMe, atkMe, now).ok, "不能攻打自己");
const allyReason = E.attackGate(atkMe, { id: "npc:文墨書院", sect: "文墨書院", npc: true, createdAt: 0 }, now);
ok(!allyReason.ok && allyReason.reason.includes("盟友"), "盟友不能攻打並說明原因");
const shieldReason = E.attackGate(atkMe, { id: "new1", sect: "新宗", npc: false, createdAt: now - 3600000 }, now);
ok(!shieldReason.ok && shieldReason.reason.includes("護盾"), "新真人宗門24小時護盾擋下");
ok(E.attackGate(atkMe, { id: "old1", sect: "老宗", npc: false, createdAt: now - 90000000 }, now).ok,
   "護盾過期可攻打");
const cdReason = E.attackGate({ ...atkMe, lastAttackAt: now }, npcT, now + 3600000);
ok(!cdReason.ok && cdReason.reason.includes("冷卻"), "攻打冷卻4小時擋下（重送不能重複搶）");
ok(E.attackGate({ ...atkMe, lastAttackAt: now }, npcT, now + E.ATTACK_COOLDOWN_MS).ok, "4小時後可再攻打");
eq(E.ATTACK_COOLDOWN_MS, 14400000, "攻打冷卻=4小時");
ok(E.allyGate(atkMe, npcT).ok, "聲望258可與NPC結盟（自動接受）");
const lowFame = E.allyGate({ ...atkMe, fame: 50 }, npcT);
ok(!lowFame.ok && lowFame.reason.includes("100"), "聲望不足100與NPC結盟被拒並說明");
ok(!E.allyGate(atkMe, { id: "npc:文墨書院", sect: "文墨書院", npc: true }).ok, "已是盟友不能重複結盟");
ok(!E.allyGate(atkMe, atkMe).ok, "不能跟自己結盟");
ok(E.allyGate({ ...atkMe, fame: 0 }, { id: "real1", sect: "真人宗", npc: false }).ok,
   "與真人結盟不受聲望限制（送申請）");
const dupReq = E.allyGate(atkMe, { id: "real1", sect: "真人宗", npc: false, allyRequestsFrom: ["me1"] });
ok(!dupReq.ok && dupReq.reason.includes("已送出"), "重複送結盟申請被擋");

console.log("== 舊資料相容 ==");
const oldSect = { leader: "夜袍客", sect: "天工門", faction: "中立", lingshi: 5618, disciples: 194,
  power: 326, fame: 258, policies: [{ text: "舊政策", at: now, yield: { lingshi: 120, disciples: 0, power: 0, fame: 0 }, lastYieldAt: now, yieldAcc: {} }],
  pending: [], buildings: [], createdAt: now - 86400000, lastPolicyAt: 0, lastIncomeAt: now };
ok(E.hourlyLingshi(oldSect) === 192, "舊宗門（無allies等新欄位）總收益計算不壞：60+120x1.1=192");
ok(E.attackGate(oldSect, npcT, now).ok, "舊宗門無lastAttackAt可攻打");
const oldTrial = E.parseTrial(JSON.stringify({ me: { ...oldSect }, npcs: E.NPC_SECTS, feed: [] }));
eq([oldTrial.me.allies, oldTrial.me.lastAttackAt], [[], 0], "舊試玩存檔補新欄位不壞");

console.log("== 三功能後端一致性 ==");
// 後端 FEATURES 段抽出實際執行，與前端同一組數字
const featSrc = ts.match(/\/\*FEATURES-START\*\/([\s\S]*?)\/\*FEATURES-END\*\//);
ok(!!featSrc, "後端有 FEATURES 段");
const featHtml = html.match(/\/\*FEATURES-START\*\/([\s\S]*?)\/\*FEATURES-END\*\//);
ok(!!featHtml, "前端有 FEATURES 段");
const backendFeat = new Function(
  "const CAPS={self:{lingshi:[-250,400]}};const SHIELD_MS=86400000;" +
  "function buildingEffects(){return {passiveBonus:0,lingshiYield:0};}" +
  "const DECREE_RATE=0.5;function slotRateForIndex(i){return i<3?1:i===3?0.8:i===4?0.7:0.6;}" +
  "function activeDecrees(s,n){return (s.decrees||[]).filter(d=>!d.expiresAt||d.expiresAt>n);}" +
  featSrc[1].replace(/:(any|number|string)/g, "").replace(/now\?/g, "now") +
  " return {sectLevel,dailyEvent,eventMatches,eventBoostSelfDelta,attackChance,resolveAttack,attackGate,allyGate,LEVELS,WORLD_EVENTS};")();
eq(backendFeat.sectLevel(258), E.sectLevel(258), "後端等級判定與前端一致");
eq(backendFeat.dailyEvent(now).name, E.dailyEvent(now).name, "後端今日事件與前端一致");
eq(Math.round(backendFeat.attackChance(326, 550) * 100), pct(326, 550), "後端勝率與前端一致");
eq(backendFeat.resolveAttack({ power: 900, disciples: 100 }, { power: 100, lingshi: 11000 }, 0.01).loot, 500,
   "後端搶錢上限500");
ok(!backendFeat.attackGate({ id: "a", allies: ["b"], lastAttackAt: 0 },
   { id: "b", npc: true, createdAt: 0 }, now).ok, "後端盟友擋攻打");
ok(!backendFeat.allyGate({ id: "a", fame: 10, allies: [] }, { id: "npc:x", npc: true }).ok,
   "後端NPC結盟聲望門檻擋下");
for (const s of ["ATTACK_COOLDOWN_MS=14400000", "ALLY_NPC_FAME=100", "Math.min(500",
                 "eventBoostSelfDelta(clampDelta", "dailyEvent(now)", "sectLevel(u.fame).bonusPct",
                 "先進冷卻：重送請求不能重複搶錢", "allyRequests", "lastAttackAt=now"])
  ok(ts.includes(s), "後端含 " + s);
ok(html.includes("今日世界事件") && html.includes("⚔️ 攻打") && html.includes("🤝 結盟")
   && html.includes("距「") && html.includes("hourlyLingshi(m)"),
   "前端有事件橫幅/攻打/結盟/稱號進度/含加成總收益");
ok(!html.includes("+(m.policies||[]).reduce"), "前端舊總收益公式已移除（無舊數字標籤殘留）");


console.log("== 肝度：體力 ==");
const grindSect = () => ({ lingshi: 4439, disciples: 213, power: 368, fame: 292 });
const gs = grindSect(); E.ensureGrind(gs, now);
eq([gs.stamina.v, gs.equip, gs.battle], [100, { sword: 0, armor: 0, arm: 0 }, null], "舊宗門補肝度預設值");
eq([gs.lingshi, gs.disciples, gs.power], [4439, 213, 368], "補預設值不動既有靈石/弟子/戰力");
eq(gs.talent.fan + gs.talent.liang + gs.talent.tian, 213, "既有213弟子換算資質總數不變");
gs.stamina = { v: 50, at: now - 30 * 60000 };
eq(E.staminaState(gs, now).v, 56, "體力每5分鐘回1點（30分鐘+6）");
gs.stamina = { v: 99, at: now - 3600000 };
eq(E.staminaState(gs, now).v, 100, "體力回復上限100");
gs.stamina = { v: 5, at: now };
ok(E.startHunt(gs, now, () => 0.5).error.includes("體力不足"), "體力不足討伐被擋並說明");
eq(gs.stamina.v, 5, "體力不足不扣體力");

console.log("== 肝度：討伐戰鬥 ==");
const hs = grindSect(); E.ensureGrind(hs, now);
const rngHalf = () => 0.5;
const started = E.startHunt(hs, now, rngHalf);
ok(!started.error && hs.stamina.v === 90, "討伐扣10體力開場");
ok(E.startHunt(hs, now, rngHalf).error.includes("已經在討伐"), "討伐中不能重複開場");
ok(E.monsterForWave(5, rngHalf).hp > E.monsterForWave(1, rngHalf).hp, "波次越高妖獸越強");
let guard = 0, waveWon = false;
while (hs.battle && hs.battle.wave === 1 && guard++ < 20) {
  const r = E.huntMove(hs, "sword", rngHalf, now);
  if (r.waveWon) waveWon = true;
}
ok(waveWon && hs.battle.wave === 2, "飛劍斬打贏第1波進第2波");
ok(hs.battle.loot.lingshi > 0 && hs.battle.loot.materials.xuantie >= 1, "贏波累積靈石與材料");
const lootBefore = hs.battle.loot.lingshi, lingBefore = hs.lingshi;
const ret = E.retreatHunt(hs, now);
eq([ret.waves, hs.lingshi - lingBefore, hs.battle], [1, lootBefore, null], "撤退全額領取累積獎勵");
ok(E.retreatHunt(hs, now).error, "撤退後重送不能重複領獎");
ok(E.huntMove(hs, "sword", rngHalf, now).error, "沒有討伐時出招被擋");
// 護甲格擋回血
E.startHunt(hs, now, rngHalf); hs.battle.php = 100;
const armorR = E.huntMove(hs, "armor", rngHalf, now);
ok(hs.battle.php > 80 && armorR.log.join("").includes("格擋"), "機關護甲格擋並回血");
E.retreatHunt(hs, now);
// 戰敗減半
const ds = grindSect(); E.ensureGrind(ds, now); E.startHunt(ds, now, rngHalf);
ds.battle.php = 1; ds.battle.monster = { name: "測試妖獸", hp: 9999, maxHp: 9999, atk: 9999 };
ds.battle.loot.lingshi = 101; ds.battle.wave = 4;
const lingDs = ds.lingshi;
const defeat = E.huntMove(ds, "sword", rngHalf, now);
ok(defeat.defeated && defeat.got.lingshi === 50 && ds.lingshi - lingDs === 50 && ds.battle === null,
   "戰敗累積獎勵減半結算");

console.log("== 肝度：每日委託 ==");
const qs = grindSect(); E.ensureGrind(qs, now);
const qlist = E.questList(qs, now);
eq(qlist.length, 10, "每日委託恰好10個");
ok(qlist.some(q => q.id === "huntRun2") && qlist.some(q => q.id === "forge1"), "委託含討伐與鍛造核心任務");
ok(E.claimQuest(qs, "policy1", now).error.includes("還沒完成"), "未完成委託不能領獎");
E.bumpQuest(qs, "policy", now);
const claim1 = E.claimQuest(qs, "policy1", now);
ok(claim1.got.lingshi === 30, "完成政策委託領30靈石");
ok(E.claimQuest(qs, "policy1", now).error.includes("已領"), "委託獎勵不能重複領");
ok(E.claimChest(qs, now).error.includes("10 個"), "未領完10個不能開寶箱");
for (const q of E.questList(qs, now)) {
  qs.quests.progress[q.type] = Math.max(qs.quests.progress[q.type] || 0, q.target);
  if (!qs.quests.claimed.includes(q.id)) E.claimQuest(qs, q.id, now);
}
const chest = E.claimChest(qs, now);
ok(chest.got.lingshi === E.QUEST_CHEST.lingshi, "10個領完開寶箱");
ok(E.claimChest(qs, now).error.includes("已開"), "寶箱不能重複開");
E.ensureGrind(qs, now + 86400000);
eq([qs.quests.claimed.length, qs.quests.chestClaimed], [0, false], "跨日委託刷新、未領失效");
eq(E.dailyQuests("2026-12-20").length, 10, "指定日期委託10個");

console.log("== 肝度：鍛造與招募 ==");
const fs2 = grindSect(); E.ensureGrind(fs2, now);
ok(E.forgeEquip(fs2, "sword", rngHalf, now).error.includes("玄鐵不足"), "材料不足鍛造被擋並說明");
fs2.materials = { xuantie: 50, lingmu: 50, neidan: 10, xuanjing: 5 };
const powBefore = fs2.power, lingFs = fs2.lingshi;
const forged = E.forgeEquip(fs2, "sword", rngHalf, now);
eq([forged.level, forged.powerGain, fs2.power - powBefore, lingFs - fs2.lingshi],
   [1, 8, 8, 100], "鍛造飛劍1級扣100靈石、戰力+8");
const crit = E.forgeEquip(fs2, "armor", () => 0.01, now);
ok(crit.crit && crit.level === 2, "10%大成功暴擊多升一級");
eq(E.equipPowerBonus(fs2), E.equipBonusAt(1) + E.equipBonusAt(2), "裝備總加成計算正確");
fs2.equip.arm = 10;
ok(E.forgeEquip(fs2, "arm", rngHalf, now).error.includes("滿級"), "滿級裝備不能再鍛造");
ok(E.forgeCost("sword", 9).lingshi > E.forgeCost("sword", 0).lingshi * 10, "鍛造費用後期明顯變貴");
const discBefore = fs2.disciples;
const rec = E.recruitDisciples(fs2, rngHalf, now);
eq(fs2.disciples - discBefore, 5, "招募一次+5弟子");
eq(fs2.talent.fan + fs2.talent.liang + fs2.talent.tian, fs2.disciples, "招募後資質總數=弟子總數");
fs2.lingshi = 10;
ok(E.recruitDisciples(fs2, rngHalf, now).error.includes("靈石不足"), "靈石不足招募被擋");

console.log("== 肝度：經濟模擬（肝 vs 躺平）==");
let seed = 987654321;
const simRng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const sim = grindSect(); E.ensureGrind(sim, now);
const simStartLing = sim.lingshi, simStartPow = sim.power;
for (let run = 0; run < 10; run++) { // 滿體力10場，血低於30%且已打4波就撤退
  if (E.startHunt(sim, now, simRng).error) break;
  let g2 = 0;
  while (sim.battle && g2++ < 300) {
    const b = sim.battle;
    if (b.php < b.maxHp * 0.30 && b.wave >= 5) { E.retreatHunt(sim, now); break; }
    const move = b.php < b.maxHp * 0.35 ? "armor" : (b.monster.hp <= b.atk * 0.92 ? "puppet" : "sword");
    E.huntMove(sim, move, simRng, now);
  }
  if (sim.battle) E.retreatHunt(sim, now);
}
const huntGain = sim.lingshi - simStartLing;
let questGain = 0;
for (const q of E.questList(sim, now)) questGain += q.reward.lingshi || 0;
questGain += E.QUEST_CHEST.lingshi;
console.log(`    模擬：10場討伐靈石 +${huntGain}、委託+寶箱 ${questGain}、合計 ${huntGain + questGain}（躺平1小時357）`);
ok(huntGain > 350 && huntGain < 1100, "滿體力討伐收益有感但不碾壓（" + huntGain + "）");
ok(huntGain + questGain > 357 * 2 && huntGain + questGain < 357 * 4,
   "肝滿體力+委託約躺平2-4倍（" + (huntGain + questGain) + "）");
ok(sim.materials.xuantie >= 25, "10場材料夠鍛造前期裝備（玄鐵" + sim.materials.xuantie + "）");
let forgeCount = 0;
for (const item of ["sword", "sword", "sword", "armor", "arm", "armor", "arm"]) {
  if (!E.forgeEquip(sim, item, simRng, now).error) forgeCount++;
}
ok(sim.power > 400, "第一天肝完戰力過400、打文墨書院勝率過半（" + simStartPow + "→" + sim.power + "）");
ok(E.attackChance(sim.power, 400) > 0.5, "肝後打文墨書院勝率>50%");

console.log("== 肝度後端一致性 ==");
const grindSrc = ts.match(/\/\*GRIND-START\*\/([\s\S]*?)\/\*GRIND-END\*\//);
const grindHtml = html.match(/\/\*GRIND-START\*\/([\s\S]*?)\/\*GRIND-END\*\//);
ok(!!grindSrc && !!grindHtml, "前後端都有 GRIND 段");
eq(grindSrc[1], grindHtml[1], "前後端 GRIND 引擎完全相同");
for (const s of ["/api/hunt-start", "/api/hunt-move", "/api/hunt-retreat", "/api/quest-claim",
                 "/api/quest-chest", "/api/forge", "/api/recruit", "bumpQuest(me,\"policy\"",
                 "bumpQuest(me,\"explore\"", "bumpQuest(me,\"attack\"", "staminaRaw"])
  ok(ts.includes(s), "後端含 " + s);
for (const s of ["討伐妖獸（手動戰鬥）", "每日委託", "弟子培養與裝備鍛造", "撤退領獎",
                 "飛劍斬", "傀儡衝鋒", "機關護甲", "開每日寶箱", "招募弟子"])
  ok(html.includes(s), "前端有 " + s);


console.log("== 政策位擴充：等級/建築/詔令 ==");
const slotSect = (fame, councilLv) => {
  const s = { ...E.newSect("夜袍客", "天工門", "中立", now), fame };
  if (councilLv != null) E.councilBuilding(s).level = councilLv;
  return s;
};
eq(E.policySlots(slotSect(0)).total, 3, "無名小宗主政策位3");
eq(E.policySlots(slotSect(200)).total, 4, "地方名門主政策位4（杜曜安立刻能頒第4條）");
eq(E.policySlots(slotSect(500)).total, 5, "一方霸主主政策位5");
eq(E.policySlots(slotSect(1000)).total, 6, "巨擘主政策位6");
eq(E.policySlots(slotSect(2000)).total, 7, "仙朝主政策位7");
eq(E.policySlots(slotSect(199)).total, 3, "聲望199未解鎖第4位");
eq([E.policySlots(slotSect(0, 2)).buildingSlots, E.policySlots(slotSect(0, 3)).buildingSlots,
    E.policySlots(slotSect(0, 5)).buildingSlots], [0, 1, 2], "議事堂3級+1位、5級+2位");
eq(E.policySlots(slotSect(2000, 5)).total, 9, "總上限=等級7+建築2=9");
eq(E.councilBuilding(slotSect(0)).name, "議事廳", "中立宗門議事堂命名");
eq(E.councilBuilding({ ...E.newSect("甲", "乙宗", "魔道", now) }).name, "魔議殿", "魔道宗門議事堂命名");
const councilSect = slotSect(0);
eq(E.councilBuilding(councilSect).cost, 600, "議事堂造價600（與建築曲線一致）");
eq(E.buildCost(E.councilBuilding(councilSect)), 600, "議事堂建造費用600");
E.councilBuilding(councilSect).level = 2;
eq(E.buildCost(E.councilBuilding(councilSect)), Math.round(600 * Math.pow(1.8, 2)), "議事堂升級費用1.8倍曲線");
ok(E.buildingEffectText(E.councilBuilding(councilSect)).includes("主政策位"), "議事堂效果文字顯示加位");
ok(E.clampBuilding({ name: "議事堂", desc: "x", kind: "policySlots", value: 1, cost: 600 }) === null,
   "AI 不能生成 policySlots 建築（固定建築防作弊）");
let gateSect = slotSect(292);
gateSect.policies = [{ text: "一", at: now }, { text: "二", at: now }, { text: "三", at: now }];
ok(E.policyGate(gateSect, now, "main").ok, "地方名門已有3條仍可頒第4條");
gateSect.policies.push({ text: "四", at: now });
const fullGate = E.policyGate(gateSect, now, "main");
ok(!fullGate.ok && fullGate.reason.includes("等級4+建築0") && fullGate.reason.includes("一方霸主")
   && fullGate.reason.includes("議事堂"), "主政策滿擋下並顯示等級/建築/下一解鎖");
let dropSect = slotSect(100);
dropSect.policies = [1, 2, 3, 4].map(i => ({ text: "政" + i, at: now }));
ok(!E.policyGate(dropSect, now, "main").ok && dropSect.policies.length === 4,
   "聲望掉級超額不刪政策、擋新頒");
eq([0, 1, 2, 3, 4, 5, 8].map(i => E.slotRateForIndex(i)),
   [1, 1, 1, 0.8, 0.7, 0.6, 0.6], "位序倍率100/100/100/80/70/60/60");
eq(E.scaleSelfDelta({ lingshi: 200, disciples: 10, power: -10, fame: 5 }, 0.8),
   { lingshi: 160, disciples: 8, power: -10, fame: 4 }, "即時正收益80%、代價不打折");
eq(E.scaleTargetDelta({ lingshi: -100, disciples: -10, power: 10, fame: 0 }, 0.5),
   { lingshi: -50, disciples: -5, power: 5, fame: 0 }, "對方影響依倍率往零縮");
const yieldSect = (n, fame) => ({ ...slotSect(fame || 0),
  policies: Array.from({ length: n }, (_, i) => ({ text: "政" + i, at: now,
    yield: { lingshi: 100, disciples: 0, power: 0, fame: 0 }, lastYieldAt: now, yieldAcc: {} })) });
eq(E.applyPolicyYield(yieldSect(3), now + 10 * 3600000).lingshi, 3000, "既有3條收益100%不變");
eq(E.applyPolicyYield(yieldSect(4), now + 10 * 3600000).lingshi, 3800, "第4條結算80%（3000+800）");
eq(E.applyPolicyYield(yieldSect(6), now + 10 * 3600000).lingshi, 5100, "第5條70%第6條60%結算");
eq(E.applyPolicyYield(yieldSect(4, 200), now + 10 * 3600000).lingshi, 4180,
   "倍率疊等級加成：3800x1.1=4180");
let wash = yieldSect(4);
E.applyPolicyYield(wash, now + 3600000);
const washRep = E.repealPolicy(wash, 0, "main");
wash = washRep.me; wash.policies.forEach(p => p.lastYieldAt = now + 3600000);
eq(E.slotRateForIndex(wash.policies.length), 0.8, "廢止後新頒仍佔第4位80%，不能洗成100%");
eq(E.applyPolicyYield(wash, now + 11 * 3600000).lingshi, 3000, "遞補後3條100%結算正確");
let decreeSect = slotSect(292);
decreeSect.decrees = [{ text: "詔令", at: now, expiresAt: now + E.DECREE_MS,
  yield: { lingshi: 100, disciples: 2, power: 0, fame: 0 }, lastYieldAt: now, yieldAcc: {} }];
eq(E.applyPolicyYield(decreeSect, now + 10 * 3600000).lingshi, 550,
   "詔令收益五成疊等級+10%：100x0.5x1.1x10=550");
let decreeSect2 = slotSect(0);
decreeSect2.decrees = [{ text: "詔令", at: now, expiresAt: now + E.DECREE_MS,
  yield: { lingshi: 100, disciples: 0, power: 0, fame: 0 }, lastYieldAt: now, yieldAcc: {} }];
eq(E.applyPolicyYield(decreeSect2, now + 72 * 3600000).lingshi, 1200,
   "詔令只結算到24小時到期（100x0.5x24=1200，不超發）");
eq(decreeSect2.decrees.length, 0, "詔令到期自動移除");
let decreeGateSect = slotSect(0);
decreeGateSect.decrees = [1, 2].map(i => ({ text: "詔" + i, at: now, expiresAt: now + E.DECREE_MS }));
ok(!E.policyGate(decreeGateSect, now, "decree").ok, "詔令滿2條擋下");
decreeGateSect.decrees = [{ text: "舊詔", at: now - E.DECREE_MS, expiresAt: now - 1000 }];
ok(E.policyGate(decreeGateSect, now, "decree").ok, "詔令到期後空出位子");
decreeGateSect.lastDecreeAt = now;
const dcd = E.policyGate(decreeGateSect, now + 10000, "decree");
ok(!dcd.ok && dcd.waitSec === 20, "詔令獨立冷卻30秒");
ok(E.policyGate({ ...slotSect(0), lastDecreeAt: now }, now + 10000, "main").ok,
   "主政策與詔令冷卻互不影響");
const decreeRep = E.repealPolicy(decreeSect, 0, "decree");
ok(decreeRep && decreeRep.me.decrees.length === 0, "詔令可提前廢止");
const evDelta = E.eventBoostSelfDelta({ lingshi: 100, disciples: 10 }, true).delta;
eq(E.scaleSelfDelta(evDelta, E.DECREE_RATE).lingshi, 100, "詔令命中事件：100加倍200再五成=100");
eq(E.scaleSelfDelta(E.eventBoostSelfDelta({ lingshi: 100 }, false).delta, E.DECREE_RATE).lingshi, 50,
   "詔令未命中事件五成");
const rateSect = yieldSect(4, 200);
rateSect.decrees = [{ text: "詔", at: now, expiresAt: now + E.DECREE_MS,
  yield: { lingshi: 100, disciples: 0, power: 0, fame: 0 }, lastYieldAt: now, yieldAcc: {} }];
eq(Math.round(E.policyLingshiRate(rateSect, now)), 473, "政策收益顯示含位序/詔令/等級：(380+50)x1.1=473/時");
eq(E.hourlyLingshi(rateSect, now), 533, "總收益顯示=被動60+473=533/時");
eq(E.applyPolicyYield(rateSect, now + 10 * 3600000).lingshi, 4730, "10小時結算=顯示473x10，顯示與入帳一致");
ok(E.effectiveYieldText({ yield: { lingshi: 100, power: 2 } }, 0.8, 10).includes("88"),
   "單條收益顯示含倍率與等級加成");
const oldSlotSect = { leader: "夜袍客", sect: "天工門", faction: "中立", lingshi: 4902,
  disciples: 213, power: 368, fame: 313, policies: [1, 2, 3].map(i => ({ text: "舊" + i, at: now,
  yield: { lingshi: 90, disciples: 0, power: 0, fame: 0 }, lastYieldAt: now, yieldAcc: {} })),
  buildings: [{ name: "飛劍坊", desc: "x", kind: "powerYield", value: 2, cost: 800, level: 1, lastYieldAt: now, yieldAcc: {} }] };
E.ensureSlots(oldSlotSect);
eq([oldSlotSect.decrees.length, oldSlotSect.buildings.length, E.policySlots(oldSlotSect).total],
   [0, 2, 4], "舊宗門補詔令欄位+議事堂、既有建築保留、地方名門4位");
E.ensureSlots(oldSlotSect);
eq(oldSlotSect.buildings.length, 2, "ensureSlots 冪等不重複加議事堂");
const oldTrial2 = E.parseTrial(JSON.stringify({ me: { ...oldSlotSect, buildings: oldSlotSect.buildings.slice(0, 1) },
  npcs: E.NPC_SECTS, feed: [] }));
eq(E.policySlots(oldTrial2.me).total, 4, "舊試玩存檔補政策位不壞");

console.log("== 政策位後端一致性 ==");
const slotSrc = ts.match(/\/\*SLOT-START\*\/([\s\S]*?)\/\*SLOT-END\*\//);
const slotHtml = html.match(/\/\*SLOT-START\*\/([\s\S]*?)\/\*SLOT-END\*\//);
ok(!!slotSrc && !!slotHtml, "前後端都有 SLOT 段");
eq(slotSrc[1], slotHtml[1], "前後端 SLOT 引擎完全相同");
for (const s of ['body.kind==="decree"', "slotRateForIndex(me.policies.length)",
                 "scaleSelfDelta(boosted.delta,rate)", "expiresAt:now+DECREE_MS",
                 "activeDecrees(me,now).length>=MAX_DECREES", "ensureSlots(me)",
                 'body.kind==="decree"?"decrees":"policies"'])
  ok(ts.includes(s), "後端含 " + s);
for (const s of ["主政策", "臨時詔令", "議事堂", "收益倍率依位序", "kindSel", "data-repeal-decree"])
  ok(html.includes(s), "前端有 " + s);
ok(!html.includes("MAX_POLICIES") && !ts.includes("MAX_POLICIES"), "舊上限3常數已移除");

console.log("== 測試宗門清理（2026-12-20）==");
const cleanupSrc = ts.match(/\/\*CLEANUP-START\*\/([\s\S]*?)\/\*CLEANUP-END\*\//);
ok(!!cleanupSrc, "後端有 CLEANUP 段");
const cleanup = new Function(cleanupSrc[1] + "\nreturn {CLEANUP_SECTS,cleanupTestSects};")();
eq(cleanup.CLEANUP_SECTS.length, 10, "清理清單恰好 10 家");
ok(!cleanup.CLEANUP_SECTS.some(a => a[0] === "denny2048"), "清理清單不含 denny2048");
const mkUser = (username, sect, leader, extra = {}) => ({ username, sect, leader, npc: false,
  lingshi: 1000, disciples: 50, power: 100, fame: 0, policies: [], allies: [], allyRequests: [], ...extra });
const cleanupDb = { users: {}, sessions: { sDenny: "denny2048", sTest: "jiahao_grind", sGuest: "guest_597b78bf" },
  feed: [{ sect: "天工門", headline: "天工門招賢令" }, { sect: "嘉豪測試宗門", headline: "測試" },
         { sect: "玄天宗", headline: "NPC 大事" }],
  chat: [{ sect: "嘉豪肝度驗證", who: "嘉豪", text: "x" }, { sect: "天工門", who: "夜袍客", text: "y" }] };
cleanupDb.users.denny2048 = mkUser("denny2048", "天工門", "夜袍客",
  { lingshi: 418, disciples: 273, power: 491, fame: 359, allies: ["npc:仙丹宗", "jiahao_grind"],
    allyRequests: [{ fromId: "guest_2d741cee" }, { fromId: "npc:玄天宗" }] });
cleanupDb.users["npc:仙丹宗"] = mkUser("npc:仙丹宗", "仙丹宗", "NPC 掌門", { npc: true, allies: ["denny2048"] });
for (const [id, sect, leader] of cleanup.CLEANUP_SECTS) cleanupDb.users[id] = mkUser(id, sect, leader);
ok(cleanup.cleanupTestSects(cleanupDb) === true, "清理有執行刪除");
eq(Object.keys(cleanupDb.users).sort(), ["denny2048", "npc:仙丹宗"], "只刪清單 10 家，保留 denny2048 與 NPC");
eq([cleanupDb.users.denny2048.lingshi, cleanupDb.users.denny2048.disciples,
    cleanupDb.users.denny2048.power, cleanupDb.users.denny2048.fame], [418, 273, 491, 359],
   "denny2048 數字未被清理改動");
eq(cleanupDb.users.denny2048.allies, ["npc:仙丹宗"], "盟友引用清理、仙丹宗保留");
eq(cleanupDb.users.denny2048.allyRequests.map(r => r.fromId), ["npc:玄天宗"], "結盟申請引用清理");
eq(cleanupDb.sessions, { sDenny: "denny2048" }, "被刪宗門 session 清除、真人 session 保留");
eq(cleanupDb.feed.map(f => f.sect), ["天工門", "玄天宗"], "feed 清測試宗門、同名天工門紀錄保留");
eq(cleanupDb.chat.map(c => c.sect), ["天工門"], "chat 清測試宗門、真人發言保留");
ok(cleanup.cleanupTestSects(cleanupDb) === false, "清理重跑冪等（無可刪回 false）");
eq(Object.keys(cleanupDb.users).length, 2, "重跑不再刪任何宗門");
const reuseDb = { users: { guest_597b78bf: mkUser("guest_597b78bf", "新真人宗門", "別人"),
    jiahao_grind: mkUser("jiahao_grind", "嘉豪肝度驗證二號", "冒充者") },
  sessions: {}, feed: [], chat: [] };
ok(cleanup.cleanupTestSects(reuseDb) === false && Object.keys(reuseDb.users).length === 2,
   "id 重用但宗門名/掌門不符時不刪");
ok(ts.includes("const cleaned=cleanupTestSects(db)"), "後端每次請求執行清理遷移");
ok(!ts.includes("/api/cleanup") && !ts.includes("/api/delete"), "沒有公開刪除端點");

console.log(`\n結果：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
