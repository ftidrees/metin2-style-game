// Details layer: NPCs, named places, starter quests, titles, descriptions,
// day/night + weather. Shared by server (quest authority) and client (UI).
// Original names/dialogue only.
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.DETAILS = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  // ---------- class / skill / item descriptions (tooltips + creation preview) ----------
  const CLASS_DESC = {
    warrior: 'مقاتل قريب صلب: صحة ودفاع عاليان وضربات منطقة واسعة. مناسب للمبتدئين والقتال وسط الوحوش.',
    mage: 'ضرر سحري بعيد المدى: نيزك وتجميد وبرق، لكن صحته قليلة. ابقَ بعيدًا عن الوحوش.',
    assassin: 'ضرر مفاجئ عالٍ: اختفاء وطعنة ظهر وسم. سريع لكنه هش إذا انكشف.',
    archer: 'رامٍ بعيد المدى: مطر سهام وسهم ناري وفخاخ إبطاء. ممتاز لصيد الوحوش الطائرة.',
    shaman: 'داعم المجموعة: علاج وبركات هجوم ودفاع وإحياء الساقطين. لا غنى عنه بالحرب والكهوف.',
  };
  const SKILL_DESC = {
    spin: 'يدور بالسيف ويضرب كل من حوله.', slam: 'ضربة أرضية قوية تهز الأرض حولك.',
    shout: 'يرفع هجومك مؤقتًا.', shield: 'يرفع دفاعك مؤقتًا.',
    meteor: 'نيزك ناري ينفجر بمنطقة الهدف.', freeze: 'يجمد الأعداء ويبطئ حركتهم.',
    chain: 'برق يصيب منطقة واسعة حول الهدف.', blink: 'ينقلك فورًا مسافة قصيرة باتجاه الهدف.',
    vanish: 'تختفي عن الوحوش واللاعبين، وضربتك التالية ×1.8.', backstab: 'طعنة قاتلة بضرر عالٍ من قرب.',
    shadowstep: 'خطوة ظل تنقلك فورًا للأمام.', poison: 'سحابة سم تضر الأعداء باستمرار.',
    arrowrain: 'مطر سهام يغطي منطقة الهدف.', firearrow: 'سهم ناري بضرر مركز عالٍ.',
    backflip: 'قفزة خلفية سريعة للهروب.', trap: 'فخ يبطئ الأعداء بمنطقته.',
    heal: 'يعالجك ومجموعتك القريبة.', warblessing: 'يرفع هجوم المجموعة القريبة.',
    guardblessing: 'يرفع دفاع المجموعة القريبة.', revive: 'يحيي رفيقًا ساقطًا بمجموعتك قريبًا منك.',
  };
  const ITEM_DESC = {
    potion_hp: 'تستعيد 160 صحة فورًا.', potion_hp_l: 'تستعيد 420 صحة فورًا.',
    potion_mp: 'تستعيد 120 مانا فورًا.', herb: 'مكون طبخ، ويطيح من الوحوش.',
    bait: 'طُعم صيد يباع بالمتجر العام.', rod: 'صنارة لازمة لصيد السمك عند الأرصفة (F).',
    meat: 'لحم وحوش، يطبخ عند نار الطبخ.', food: 'أكلة مطبوخة: تشبع وتعطي بفًا مؤقتًا.',
    fish: 'سمكة مصطادة: تباع أو تطبخ. الندرة ترفع قيمتها.',
    weapon: 'سلاح يجهز بالحقيبة. الندرة والتطوير + يرفعان هجومه وقيمته. يتلف مع الاستخدام ويصلح عند الحداد.',
    armor: 'درع يجهز بالحقيبة. الندرة ترفع دفاعه وقيمته. يتلف مع الضرب ويصلح عند الحداد.',
  };
  const RARITY_DESC = { common: 'عادي', uncommon: 'غير عادي', rare: 'نادر', epic: 'ملحمي', legendary: 'أسطوري' };

  // ---------- NPCs: one per service building + village guide + fisherman ----------
  // Position is derived from the map's buildings/docks/plaza, so NPCs exist on
  // every village map without duplicating coordinates.
  const NPC_ROLES = {
    guide:      { icon: '🧭', role: 'مرشد القرية', names: { red: 'المرشد سالم', blue: 'المرشدة نورة', yellow: 'المرشد راشد' },
      lines: ['أهلًا بك في قريتنا! دائرة الأمان الذهبية بالنص لا قتال داخلها.',
              'الوحوش برا الأسوار تعطي خبرة وغنائم، والأحجار المتوهجة تستدعي موجات إذا ضربتها.',
              'إذا ضعت، افتح الخريطة المصغرة وارجع للساحة. وجرّب مهام البداية، ترشدك خطوة بخطوة.'] },
    blacksmith: { icon: '⚒️', role: 'الحداد', names: { red: 'الحداد أبو فهد', blue: 'الحدادة هيا', yellow: 'الحداد منصور' },
      lines: ['أطوّر سلاحك حتى +9، وكل ما زاد التطوير قلّت فرصة النجاح وارتفع الثمن.',
              'السلاح يتلف مع الاستخدام، صلّحه عندي قبل ما تنكسر قوته.',
              'الأسلحة النادرة تطيح من الوحوش والأحجار، لا من عندي.'] },
    warehouse:  { icon: '📦', role: 'أمين المستودع', names: { red: 'الأمين خالد', blue: 'الأمينة ريم', yellow: 'الأمين سعد' },
      lines: ['أغراضك عندي بأمان، وحسابك وشخصيتك محفوظة على السيرفر.',
              'وسّع مستودعك إذا ضاق عليك، الثمن يزيد مع كل توسعة.'] },
    general:    { icon: '🏪', role: 'صاحب المتجر العام', names: { red: 'التاجر وليد', blue: 'التاجرة لينا', yellow: 'التاجر حمد' },
      lines: ['عندي جرعات وأعشاب وصنارة صيد وطُعم.',
              'أشتري منك بثمن أقل من ثمن البيع، السوق بين اللاعبين أربح لك أحيانًا.'] },
    armor:      { icon: '🛡️', role: 'بائع الدروع', names: { red: 'الدرّاع ماجد', blue: 'الدرّاعة سارة', yellow: 'الدرّاع طلال' },
      lines: ['درع عشوائي الندرة بمستواك، حظك يحدد ندرته.',
              'الدرع النادر يفرق كثير قدام وحوش الخريطة الثانية.'] },
    potions:    { icon: '🧪', role: 'بائع الجرعات', names: { red: 'العطار ناصر', blue: 'العطارة دانة', yellow: 'العطار فادي' },
      lines: ['جرعة صحة قبل ما تطلع للصيد، لا ترجع لي ميتًا.',
              'الجرعة الكبيرة تنفع قدام الزعماء وقطاع الطرق.'] },
    stable:     { icon: '🐴', role: 'سائس الإسطبل', names: { red: 'السائس بدر', blue: 'السائسة جود', yellow: 'السائس عادل' },
      lines: ['الخيول أنواع ولكل حصان مهارة تتطور مع الركوب. القفزة بزر G.',
              'المخلوقات الطائرة تنركب، والصغيرة تركب كتفك وتعطيك بفًا وتهاجم معك.'] },
    fisher:     { icon: '🎣', role: 'الصياد', names: { red: 'الصياد أبو ريان', blue: 'الصيادة مريم', yellow: 'الصياد زيد' },
      lines: ['ارمِ الصنارة بـF وانتظر العضة، واضغط بسرعة عندها. التوقيت هو السر.',
              'السمك النادر قيمته عالية، وينطبخ لبفات. الصيد صعب ويبغى صبرًا.'] },
  };
  // NPCs present on a map: guide at plaza, one per service building, fisher at first dock.
  function npcsForMap(map) {
    if (!map || map.warGround || map.caveInterior) return [];
    const out = [map.scaled ? { id: 'guide', x: map.spawn.x + 130, y: map.spawn.y - 230 } : { id: 'guide', x: map.safe.x + 95, y: map.safe.y - 65 }];
    for (const b of map.buildings || []) if (NPC_ROLES[b.type]) {
      if (b.door) { // full-scale map: beside the real door
        out.push({ id: b.type, x: Math.round(b.door.x + Math.cos(b.face) * 120), y: Math.round(b.door.y - Math.sin(b.face) * 120), face: b.face });
        continue; }
      // Stand in the street in front of the door, facing the plaza: reachable
      // after the v3.2 district expansion and never buried inside the building.
      const dx = map.safe.x - b.x, dy = map.safe.y - b.y, d = Math.hypot(dx, dy) || 1;
      const front = Math.max(b.w, b.h) / 2 + 58;
      out.push({ id: b.type, x: Math.round(b.x + dx / d * front), y: Math.round(b.y + dy / d * front) });
    }
    if (map.docks && map.docks[0]) out.push({ id: 'fisher', x: map.docks[0].x + 70, y: map.docks[0].y + 10 });
    return out.map(n => Object.assign(n, { icon: NPC_ROLES[n.id].icon, role: NPC_ROLES[n.id].role,
      name: NPC_ROLES[n.id].names[map.kingdom || 'red'] || NPC_ROLES[n.id].role }));
  }

  // ---------- named places (signposts + "entered area" toast + minimap labels) ----------
  const PLACES = {
    map1: [ { ar: 'ساحة القرية الحمراء', x: 8000, y: 8000, r: 1750 }, { ar: 'بحيرة الفجر', x: 2834, y: 3086, r: 1900 },
      { ar: 'بحيرة الشلال', x: 13292, y: 3464, r: 2000 }, { ar: 'حقول الذئاب', x: 1700, y: 5700, r: 2300 },
      { ar: 'مراعي الخنازير', x: 14300, y: 5800, r: 2300 }, { ar: 'غابة الدببة', x: 3400, y: 14300, r: 3000 },
      { ar: 'معسكر قطاع الطرق', x: 12200, y: 14200, r: 2800 }, { ar: 'نهر الحقول', x: 8300, y: 12750, r: 900 },
      { ar: 'ممر الذئاب السوداء', x: 7600, y: 1700, r: 1700 } ],
    map2: [ { ar: 'القرية الثانية', x: 1300, y: 1980, r: 430 }, { ar: 'ممر النمور', x: 1300, y: 1250, r: 620 },
      { ar: 'وكر زعيم القطاع', x: 2000, y: 700, r: 560 }, { ar: 'أرض العمالقة', x: 650, y: 550, r: 560 },
      { ar: 'مدخل الكهف', x: 1300, y: 260, r: 330 } ],
    blue1: [ { ar: 'ساحة قرية الثلج', x: 1300, y: 1300, r: 470 }, { ar: 'البحيرة المتجمدة الغربية', x: 430, y: 480, r: 340 },
      { ar: 'البحيرة المتجمدة الشرقية', x: 2180, y: 560, r: 370 }, { ar: 'غابة ذئاب الثلج', x: 600, y: 600, r: 520 },
      { ar: 'مراعي الناب الجليدي', x: 2000, y: 600, r: 520 }, { ar: 'أرض الدببة القطبية', x: 550, y: 1900, r: 560 },
      { ar: 'معسكر قطاع الصقيع', x: 2050, y: 1850, r: 560 }, { ar: 'النهر المتجمد', x: 1300, y: 2030, r: 420 } ],
    blue2: [ { ar: 'قرية الصنوبر', x: 1300, y: 1980, r: 430 }, { ar: 'ممر النمر الأبيض', x: 1300, y: 1250, r: 620 },
      { ar: 'وكر زعيم الصقيع', x: 2000, y: 700, r: 560 }, { ar: 'أرض العملاق الجليدي', x: 650, y: 550, r: 560 },
      { ar: 'مدخل كهف الجليد', x: 1300, y: 260, r: 330 } ],
    yellow1: [ { ar: 'ساحة قرية الكثبان', x: 1300, y: 1300, r: 470 }, { ar: 'واحة النخيل الغربية', x: 430, y: 480, r: 340 },
      { ar: 'الواحة الكبيرة الشرقية', x: 2180, y: 560, r: 370 }, { ar: 'أرض ابن آوى', x: 600, y: 600, r: 520 },
      { ar: 'رمال العقارب', x: 2000, y: 600, r: 520 }, { ar: 'أرض الضباع', x: 550, y: 1900, r: 560 },
      { ar: 'معسكر قطاع الصحراء', x: 2050, y: 1850, r: 560 }, { ar: 'وادي الماء', x: 1300, y: 2030, r: 420 } ],
    yellow2: [ { ar: 'قرية الواحة', x: 1300, y: 1980, r: 430 }, { ar: 'ممر أسد الكثبان', x: 1300, y: 1250, r: 620 },
      { ar: 'وكر زعيم الكثبان', x: 2000, y: 700, r: 560 }, { ar: 'أرض العملاق الرملي', x: 650, y: 550, r: 560 },
      { ar: 'مدخل مغارة الكثبان', x: 1300, y: 260, r: 330 } ],
    cave_red: [ { ar: 'مدخل الكهف', x: 1000, y: 1780, r: 320 }, { ar: 'قاعة العناكب', x: 1000, y: 900, r: 620 },
      { ar: 'عرش زعيم الكهف', x: 1000, y: 320, r: 420 } ],
    cave_blue: [ { ar: 'مدخل كهف الجليد', x: 1000, y: 1780, r: 320 }, { ar: 'قاعة الجليد', x: 1000, y: 900, r: 620 },
      { ar: 'عرش زعيم الجليد', x: 1000, y: 320, r: 420 } ],
    cave_yellow: [ { ar: 'مدخل المغارة', x: 1000, y: 1780, r: 320 }, { ar: 'قاعة الرمال', x: 1000, y: 900, r: 620 },
      { ar: 'عرش زعيم المغارة', x: 1000, y: 320, r: 420 } ],
    war: [ { ar: 'معسكر الدخول الآمن', x: 1300, y: 2350, r: 340 }, { ar: 'نقطة الشمال', x: 1300, y: 450, r: 300 },
      { ar: 'نقطة الغرب', x: 450, y: 1300, r: 300 }, { ar: 'نقطة الشرق', x: 2150, y: 1300, r: 300 },
      { ar: 'بحيرة الساحة', x: 1300, y: 1300, r: 340 } ],
  };
  function placeAt(mapId, x, y) {
    let best = null, bd = 1e9;
    for (const p of PLACES[mapId] || []) { const d = Math.hypot(x - p.x, y - p.y); if (d < p.r && d < bd) { bd = d; best = p; } }
    return best;
  }

  // ---------- starter quest chain (server-authoritative progress) ----------
  // event: which server event advances it. Rewards are modest on purpose so
  // they do not inflate the economy (see ECONOMY.md): mostly XP + supplies.
  const QUESTS = [
    { id: 'talk_guide', ar: 'أهلًا بك في المملكة', desc: 'كلم مرشد القرية بالساحة (اقترب واضغط E).', event: 'npcTalk', npc: 'guide', need: 1, reward: { xp: 40, gold: 20 } },
    { id: 'kill_5', ar: 'أول صيد', desc: 'اقتل 5 وحوش برا القرية.', event: 'kill', need: 5, reward: { xp: 90, gold: 30, item: 'potion_hp' } },
    { id: 'fish_1', ar: 'صبر الصياد', desc: 'اصطد سمكة عند رصيف الصيد (F ثم F عند العضة).', event: 'fish', need: 1, reward: { xp: 70, gold: 25 } },
    { id: 'cook_1', ar: 'طبخة أولى', desc: 'اطبخ أكلة عند نار الطبخ.', event: 'cook', need: 1, reward: { xp: 80, gold: 25, item: 'herb' } },
    { id: 'stone_1', ar: 'الحجر المتوهج', desc: 'اضرب حجرًا متوهجًا بمناطق الصيد واصمد لموجته.', event: 'stoneHit', need: 1, reward: { xp: 120, gold: 50 } },
    { id: 'level_5', ar: 'مغامر صاعد', desc: 'اوصل لفل 5.', event: 'level', need: 5, reward: { xp: 150, gold: 80, item: 'potion_hp_l' } },
    { id: 'talk_shops', ar: 'جولة الخدمات', desc: 'كلم الحداد والسائس وبائع الجرعات.', event: 'npcTalkSet', npcs: ['blacksmith', 'stable', 'potions'], need: 3, reward: { xp: 100, gold: 40 } },
    { id: 'kill_25', ar: 'حارس الحقول', desc: 'اقتل 25 وحشًا إجمالًا بعد هذه المهمة.', event: 'kill', need: 25, reward: { xp: 350, gold: 150, item: 'potion_hp_l' } },
  ];
  function questState(c) {
    if (!c.quest || typeof c.quest !== 'object') c.quest = { index: 0, progress: 0, seen: [] };
    if (!Array.isArray(c.quest.seen)) c.quest.seen = [];
    return c.quest;
  }
  function currentQuest(c) { const q = questState(c); return QUESTS[q.index] || null; }
  // Advance quest progress for a server event. Returns {completed, quest} when
  // the current quest finishes (caller grants reward), else null.
  function questEvent(c, event, data) {
    const q = questState(c), def = QUESTS[q.index];
    if (!def || def.event !== event) return null;
    if (event === 'npcTalk' && data && data.npc !== def.npc) return null;
    if (event === 'npcTalkSet') {
      if (!data || !def.npcs.includes(data.npc) || q.seen.includes(data.npc)) return null;
      q.seen.push(data.npc); q.progress = q.seen.length;
    } else if (event === 'level') {
      q.progress = Math.min(def.need, (data && data.level) || c.level || 1);
    } else {
      q.progress = Math.min(def.need, q.progress + 1);
    }
    if (q.progress >= def.need) { q.index++; q.progress = 0; q.seen = [];
      const next = QUESTS[q.index] || null;
      if (next && next.event === 'level') q.progress = Math.min(next.need, c.level || 1);
      return { completed: def, next }; }
    return { progress: q.progress, need: def.need, quest: def };
  }
  function questPublic(c) {
    const q = questState(c), def = QUESTS[q.index] || null;
    return { index: q.index, total: QUESTS.length,
      current: def ? { id: def.id, ar: def.ar, desc: def.desc, progress: q.progress, need: def.need,
        reward: def.reward } : null };
  }

  // ---------- titles + lifetime stats ----------
  function statsOf(c) {
    if (!c.stats || typeof c.stats !== 'object') c.stats = {};
    for (const k of ['kills', 'bossKills', 'stonesBroken', 'fishCaught', 'deaths', 'pvpKills'])
      if (!Number.isFinite(c.stats[k])) c.stats[k] = 0;
    return c.stats;
  }
  function titleFor(c) {
    const s = statsOf(c), lvl = c.level || 1;
    if (s.bossKills >= 3) return '👑 قاهر الزعماء';
    if (s.bossKills >= 1) return '⚜️ صياد الزعماء';
    if (lvl >= 30) return '🌟 أسطورة الممالك';
    if (lvl >= 20) return '🏆 بطل المملكة';
    if (lvl >= 12) return '⚔️ محارب مخضرم';
    if (lvl >= 5) return '🧭 مغامر صاعد';
    return '🌱 مبتدئ';
  }

  // ---------- day/night + weather (deterministic: every client agrees) ----------
  const DAY_MS = 24 * 60 * 1000; // one full game day = 24 real minutes
  function gameClock(now) {
    const t = ((now || Date.now()) % DAY_MS) / DAY_MS; // 0..1, 0 = midnight
    const hour = Math.floor(t * 24), minute = Math.floor((t * 24 - hour) * 60);
    // darkness 0 at midday, 1 at midnight, smooth dawn/dusk
    const darkness = Math.max(0, Math.min(0.62, (0.5 - Math.sin(t * Math.PI * 2 - Math.PI / 2) * 0.5) * 0.85 - 0.12));
    return { t, hour, minute, darkness, label: (hour < 5 ? '🌙 ليل' : hour < 8 ? '🌅 فجر' : hour < 17 ? '☀️ نهار' : hour < 20 ? '🌇 غروب' : '🌙 ليل') };
  }
  // Weather changes every 6 real minutes, seeded by time bucket + terrain.
  function weatherFor(terrain, now) {
    if (!terrain || terrain.includes('cave')) return { id: 'clear', ar: 'صافي', icon: '✨' };
    const bucket = Math.floor((now || Date.now()) / (6 * 60 * 1000));
    let h = bucket * 2654435761 % 100; if (h < 0) h += 100;
    if (terrain === 'snow') return h < 45 ? { id: 'snow', ar: 'ثلج', icon: '❄️' } : h < 60 ? { id: 'blizzard', ar: 'عاصفة ثلجية', icon: '🌨️' } : { id: 'clear', ar: 'صافي', icon: '☀️' };
    if (terrain === 'desert') return h < 30 ? { id: 'sand', ar: 'غبار رملي', icon: '🏜️' } : h < 42 ? { id: 'sandstorm', ar: 'عاصفة رملية', icon: '🌪️' } : { id: 'clear', ar: 'صافي', icon: '☀️' };
    return h < 35 ? { id: 'rain', ar: 'مطر', icon: '🌧️' } : h < 48 ? { id: 'fog', ar: 'ضباب', icon: '🌫️' } : { id: 'clear', ar: 'صافي', icon: '☀️' };
  }

  return { CLASS_DESC, SKILL_DESC, ITEM_DESC, RARITY_DESC, NPC_ROLES, npcsForMap,
    PLACES, placeAt, QUESTS, questState, currentQuest, questEvent, questPublic,
    statsOf, titleFor, DAY_MS, gameClock, weatherFor };
});
