// Original world data shared by server and client. No copyrighted names/assets.
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.WORLD = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  const RARITIES = [
    { id: 'common', ar: 'عادي', color: '#b8b8b8', mult: 1, weight: 55 },
    { id: 'uncommon', ar: 'غير عادي', color: '#57d977', mult: 1.35, weight: 25 },
    { id: 'rare', ar: 'نادر', color: '#4aa3ff', mult: 1.8, weight: 12 },
    { id: 'epic', ar: 'ملحمي', color: '#b45cff', mult: 2.5, weight: 6 },
    { id: 'legendary', ar: 'أسطوري', color: '#ffb52e', mult: 3.6, weight: 2 },
  ];
  const CLASSES = {
    warrior: { id:'warrior', ar:'المحارب', icon:'⚔️', atk:22, def:6, hp:260, mp:110, range:130, color:'#5a4632', magic:false, statScale:{ vit:1.5, str:1.5, int:0.5, agi:0.8 } },
    mage: { id:'mage', ar:'الساحر', icon:'🔮', atk:18, def:3, hp:200, mp:170, range:360, color:'#274a8f', magic:true, statScale:{ vit:0.8, str:0.5, int:1.6, agi:0.9 } },
    assassin: { id:'assassin', ar:'السفاح', icon:'🗡️', atk:24, def:4, hp:215, mp:130, range:135, color:'#2b2b3a', magic:false, statScale:{ vit:0.9, str:1.1, int:0.6, agi:1.6 } },
    archer: { id:'archer', ar:'الرامي', icon:'🏹', atk:20, def:4, hp:225, mp:125, range:390, color:'#2f6b33', magic:false, statScale:{ vit:0.95, str:1.2, int:0.7, agi:1.4 } },
    shaman: { id:'shaman', ar:'الشامان', icon:'🪭', atk:17, def:5, hp:235, mp:165, range:300, color:'#7a3b69', magic:true, statScale:{ vit:1.2, str:0.7, int:1.3, agi:0.9 } },
  };
  const SKILLS = {
    warrior: [
      { id: 'spin', ar: 'دوران السيف', icon: '🌀', mp: 12, cd: 4, range: 120, aoe: 120, mult: 1.6 },
      { id: 'slam', ar: 'الضربة الأرضية', icon: '💥', mp: 18, cd: 7, range: 150, aoe: 150, mult: 2.1 },
      { id: 'shout', ar: 'صرخة القوة', icon: '📣', mp: 15, cd: 25, range: 0, aoe: 0, buff: 'atk', buffMult: 1.35, dur: 20 },
      { id: 'shield', ar: 'درع الجسد', icon: '🛡️', mp: 15, cd: 25, range: 0, aoe: 0, buff: 'def', buffMult: 1.6, dur: 20 },
    ],
    mage: [
      { id: 'meteor', ar: 'نيزك النار', icon: '☄️', mp: 22, cd: 6, range: 380, aoe: 140, mult: 2.4 },
      { id: 'freeze', ar: 'التجميد', icon: '❄️', mp: 18, cd: 8, range: 340, aoe: 130, mult: 1.5, slow: 0.45, dur: 4 },
      { id: 'chain', ar: 'البرق المتسلسل', icon: '⚡', mp: 20, cd: 7, range: 380, aoe: 200, mult: 1.9 },
      { id: 'blink', ar: 'الانتقال القصير', icon: '✨', mp: 10, cd: 5, range: 260, aoe: 0, blink: true },
    ],
    assassin: [
      { id: 'vanish', ar: 'الاختفاء', icon: '🌫️', mp: 14, cd: 18, range: 0, aoe: 0, stealth: true, dur: 8 },
      { id: 'backstab', ar: 'طعنة الظهر', icon: '🗡️', mp: 16, cd: 6, range: 150, aoe: 80, mult: 2.8 },
      { id: 'shadowstep', ar: 'خطوة الظل', icon: '👤', mp: 12, cd: 7, range: 300, aoe: 0, blink: true },
      { id: 'poison', ar: 'سحابة السم', icon: '☠️', mp: 18, cd: 9, range: 260, aoe: 150, mult: 0.8, poison: 14, dur: 6 },
    ],
    archer: [
      { id: 'arrowrain', ar: 'مطر السهام', icon: '🌧️', mp: 20, cd: 8, range: 390, aoe: 180, mult: 2.0 },
      { id: 'firearrow', ar: 'السهم الناري', icon: '🔥', mp: 16, cd: 5, range: 390, aoe: 90, mult: 2.5 },
      { id: 'backflip', ar: 'القفزة الخلفية', icon: '🤸', mp: 10, cd: 6, range: 280, aoe: 0, blink: true, blinkBack: true },
      { id: 'trap', ar: 'الفخ', icon: '🪤', mp: 14, cd: 10, range: 330, aoe: 150, mult: 1.2, slow: 0.35, dur: 5 },
    ],
    shaman: [
      { id: 'heal', ar: 'العلاج', icon: '💚', mp: 20, cd: 7, range: 0, aoe: 320, heal: 0.35 },
      { id: 'warblessing', ar: 'بركة الهجوم', icon: '🔺', mp: 18, cd: 25, range: 0, aoe: 340, buff: 'atk', buffMult: 1.3, dur: 25, party: true },
      { id: 'guardblessing', ar: 'بركة الدفاع', icon: '🔷', mp: 18, cd: 25, range: 0, aoe: 340, buff: 'def', buffMult: 1.5, dur: 25, party: true },
      { id: 'revive', ar: 'الإحياء', icon: '🕊️', mp: 35, cd: 45, range: 0, aoe: 360, revive: true },
    ],
  };
  // Combat feel + balance (server-authoritative; client only renders fx).
  const COMBAT = {
    critChance: 0.16, critMult: 1.85,
    comboWindowMs: 2400, comboMults: [1, 1.12, 1.28, 1.5], comboKnockback: 150,
    attackCdMs: [560, 520, 500, 720], // per combo step; finisher slower but heavier
    pvpDamageMult: 0.55,            // players hurt each other less than monsters
    newbieLevel: 10, newbiePvpMult: 0.3, // extra protection when a much stronger player hits a newbie
    warKillGold: 60, warKillXp: 90, warKillScore: 25,
    packAggroRadius: 430, callHelpRadius: 400,
    fleeHpFrac: 0.25, fleeTypes: ['dog', 'snowdog', 'jackal', 'scorpion', 'cavebat', 'icebat'],
    bossPhaseHp: [0.66, 0.33], bossCastEveryMs: 9000, bossCastWarnMs: 1300, bossCastRadius: 200, bossCastMult: 1.6,
  };
  // Unarmed combat: everyone can punch, the warrior excels bare-handed.
  // fistAtk = fistBase + level*fistPerLevel (added to class base attack).
  // skillMult scales damaging skills cast without a weapon: warrior skills
  // become boxing moves (stronger), mage casts by hand (weaker than staff).
  const UNARMED = {
    range: 118,
    comboNames: ['لكمة يمين', 'لكمة يسار', 'لكمة قوية', 'ركلة ختامية'],
    comboIcons: ['👊', '🤜', '💥', '🦶'],
    comboMults: [1, 1.15, 1.35, 1.85],       // finisher = kick
    attackCdMs: [420, 400, 460, 700],
    comboKnockback: 190,
    classes: {
      warrior:  { fistBase: 15, fistPerLevel: 2.7, critAdd: 0.08, blockChance: 0.18, blockReduce: 0.6, skillMult: 1.15 },
      mage:     { fistBase: 3,  fistPerLevel: 0.6, critAdd: 0,    blockChance: 0,    blockReduce: 0,   skillMult: 0.65 },
      assassin: { fistBase: 9,  fistPerLevel: 1.7, critAdd: 0.05, blockChance: 0.05, blockReduce: 0.4, skillMult: 0.8 },
      archer:   { fistBase: 6,  fistPerLevel: 1.2, critAdd: 0.02, blockChance: 0,    blockReduce: 0,   skillMult: 0.7 },
      shaman:   { fistBase: 5,  fistPerLevel: 1.0, critAdd: 0,    blockChance: 0.03, blockReduce: 0.4, skillMult: 0.75 },
    },
    // warrior skills renamed as boxing moves while unarmed
    warriorSkills: {
      spin:   { ar: 'دوران القبضات', icon: '👊' },
      slam:   { ar: 'ركلة أرضية', icon: '🦶' },
      shout:  { ar: 'صرخة القوة', icon: '📣' },
      shield: { ar: 'صد القبضات', icon: '🛡️' }, // also raises block chance while active
    },
    shieldBlockBonus: 0.17, // extra block chance while warrior shield buff active unarmed
    // Range balance: hand-cast skills keep FULL range (mage beats an unarmed
    // warrior from afar, damage scaled by skillMult); unarmed basic attacks
    // and warrior boxing skills are melee-only (range above). The warrior's
    // answer is a dash: long cooldown, so distance/skill decide the fight.
    dash: { ar: 'اندفاع المحارب', icon: '💨', distance: 240, cdMs: 14000, mp: 12 },
  };
  // Per-skill presentation: color, synthesized sound, screen shake, knockback.
  const SKILL_FX = {
    spin: { color: '#ffd76a', sfx: 'whoosh', shake: 3, knock: 70 }, slam: { color: '#ff9a3d', sfx: 'boom', shake: 9, knock: 150 },
    shout: { color: '#ffe27a', sfx: 'horn', shake: 2 }, shield: { color: '#7ab8ff', sfx: 'chime', shake: 0 },
    meteor: { color: '#ff6a2a', sfx: 'boom', shake: 10, knock: 90 }, freeze: { color: '#9fe8ff', sfx: 'ice', shake: 3 },
    chain: { color: '#c9a7ff', sfx: 'zap', shake: 5 }, blink: { color: '#cfe6ff', sfx: 'whoosh', shake: 0 },
    vanish: { color: '#9aa3b8', sfx: 'whoosh', shake: 0 }, backstab: { color: '#ff5a7a', sfx: 'stab', shake: 4, knock: 40 },
    shadowstep: { color: '#6a6a8a', sfx: 'whoosh', shake: 0 }, poison: { color: '#7dd957', sfx: 'hiss', shake: 2 },
    arrowrain: { color: '#b8e986', sfx: 'arrows', shake: 3 }, firearrow: { color: '#ff8a3d', sfx: 'fire', shake: 4, knock: 50 },
    backflip: { color: '#a8d8a8', sfx: 'whoosh', shake: 0 }, trap: { color: '#d9b48f', sfx: 'snap', shake: 3 },
    heal: { color: '#7dffb0', sfx: 'chime', shake: 0 }, warblessing: { color: '#ffb52e', sfx: 'horn', shake: 1 },
    guardblessing: { color: '#7ab8ff', sfx: 'chime', shake: 0 }, revive: { color: '#fff3b0', sfx: 'chime', shake: 2 },
  };

  // Talent trees: 2 branches per class, 5 chained nodes each (prereq = previous
  // node at rank>=1). 1 point per level from level 2 (total = level-1).
  // fx values are PER RANK; server aggregates and enforces everything.
  const TN = (id, ar, icon, max, req, desc, fx) => ({ id, ar, icon, max, req, desc, fx });
  const TALENTS = {
    warrior: [
      { id: 'w_atk', ar: 'فرع الهجوم', icon: '⚔️', nodes: [
        TN('w_atk1', 'قوة السيف', '💪', 3, null, '+4% هجوم لكل رتبة', { atk: 0.04 }),
        TN('w_atk2', 'دوران حاد', '🌀', 3, 'w_atk1', '+10% ضرر دوران السيف لكل رتبة', { skills: { spin: 0.10 } }),
        TN('w_atk3', 'ضربة ثقيلة', '🎯', 2, 'w_atk2', '+2% فرصة ضربة حرجة لكل رتبة', { crit: 0.02 }),
        TN('w_atk4', 'صرخة مدوية', '📣', 2, 'w_atk3', 'بفاتك أقوى +8% وأطول +15% لكل رتبة', { buffPow: 0.08, buffDur: 0.15 }),
        TN('w_atk5', 'إعصار المعركة', '🌪️', 1, 'w_atk4', 'قمة الفرع: الضربة الختامية بالكومبو +50% وكل مهاراتك +15%', { comboFin: 0.5, skill: 0.15 }),
      ] },
      { id: 'w_def', ar: 'فرع الدفاع', icon: '🛡️', nodes: [
        TN('w_def1', 'جلد صلب', '🧱', 3, null, '+5% دفاع لكل رتبة', { def: 0.05 }),
        TN('w_def2', 'حيوية المحارب', '❤️', 3, 'w_def1', '+5% حياة قصوى لكل رتبة', { hp: 0.05 }),
        TN('w_def3', 'درع ممتد', '🛡️', 2, 'w_def2', 'مدة بفاتك +20% لكل رتبة', { buffDur: 0.20 }),
        TN('w_def4', 'ثبات', '🗿', 2, 'w_def3', '-4% ضرر تتلقاه لكل رتبة', { dmgTaken: -0.04 }),
        TN('w_def5', 'حصن لا ينكسر', '🏰', 1, 'w_def4', 'قمة الفرع: -12% ضرر تتلقاه و+10% حياة قصوى', { dmgTaken: -0.12, hp: 0.10 }),
      ] },
    ],
    mage: [
      { id: 'm_fire', ar: 'فرع النار', icon: '🔥', nodes: [
        TN('m_fire1', 'لهب مركز', '🔥', 3, null, '+12% ضرر نيزك النار لكل رتبة', { skills: { meteor: 0.12 } }),
        TN('m_fire2', 'مانا عميقة', '🔵', 3, 'm_fire1', '+6% مانا قصوى لكل رتبة', { mp: 0.06 }),
        TN('m_fire3', 'احتراق', '🎯', 2, 'm_fire2', '+2% فرصة ضربة حرجة لكل رتبة', { crit: 0.02 }),
        TN('m_fire4', 'تسريع السحر', '⏩', 2, 'm_fire3', '-6% انتظار المهارات لكل رتبة', { cd: 0.06 }),
        TN('m_fire5', 'قلب النيزك', '☄️', 1, 'm_fire4', 'قمة الفرع: نيزك النار +60% و-10% انتظار كل المهارات', { skills: { meteor: 0.60 }, cd: 0.10 }),
      ] },
      { id: 'm_frost', ar: 'فرع الجليد والبرق', icon: '❄️', nodes: [
        TN('m_frost1', 'صقيع عميق', '❄️', 2, null, 'التجميد +10% ضرر وإبطاؤه أطول +25% لكل رتبة', { skills: { freeze: 0.10 }, slowDur: 0.25 }),
        TN('m_frost2', 'برق مركز', '⚡', 3, 'm_frost1', '+12% ضرر البرق المتسلسل لكل رتبة', { skills: { chain: 0.12 } }),
        TN('m_frost3', 'خطوة خفيفة', '👟', 2, 'm_frost2', '+3% سرعة حركة و-5% انتظار مهارات لكل رتبة', { move: 0.03, cd: 0.05 }),
        TN('m_frost4', 'تجميد قاتل', '🧊', 2, 'm_frost3', '+15% ضرر التجميد لكل رتبة', { skills: { freeze: 0.15 } }),
        TN('m_frost5', 'عاصفة العناصر', '🌩️', 1, 'm_frost4', 'قمة الفرع: كل مهاراتك +20% و+5% ضربة حرجة', { skill: 0.20, crit: 0.05 }),
      ] },
    ],
    assassin: [
      { id: 'a_shadow', ar: 'فرع الظل', icon: '🌫️', nodes: [
        TN('a_shadow1', 'خطوات خفيفة', '👟', 3, null, '+4% سرعة حركة لكل رتبة', { move: 0.04 }),
        TN('a_shadow2', 'اختفاء أطول', '🌫️', 2, 'a_shadow1', 'مدة الاختفاء +30% لكل رتبة', { stealthDur: 0.30 }),
        TN('a_shadow3', 'ضربة خفية', '🗡️', 2, 'a_shadow2', 'ضربة الاختفاء أقوى +0.25× لكل رتبة', { stealthDmg: 0.25 }),
        TN('a_shadow4', 'ظل سريع', '⏩', 2, 'a_shadow3', '-6% انتظار المهارات لكل رتبة', { cd: 0.06 }),
        TN('a_shadow5', 'سيد الظلال', '👤', 1, 'a_shadow4', 'قمة الفرع: +8% ضربة حرجة وضربة الاختفاء +0.5×', { crit: 0.08, stealthDmg: 0.5 }),
      ] },
      { id: 'a_poison', ar: 'فرع السم والطعنة', icon: '☠️', nodes: [
        TN('a_poison1', 'نصل مسموم', '☠️', 3, null, '+20% ضرر السم المستمر لكل رتبة', { poison: 0.20 }),
        TN('a_poison2', 'طعنة قاتلة', '🗡️', 3, 'a_poison1', '+12% ضرر طعنة الظهر لكل رتبة', { skills: { backstab: 0.12 } }),
        TN('a_poison3', 'نزيف', '🩸', 2, 'a_poison2', 'تستعيد 2% من ضررك على الوحوش حياة لكل رتبة', { lifesteal: 0.02 }),
        TN('a_poison4', 'سم مركز', '🧪', 2, 'a_poison3', '+25% ضرر السم المستمر لكل رتبة', { poison: 0.25 }),
        TN('a_poison5', 'ملك السموم', '👑', 1, 'a_poison4', 'قمة الفرع: السم +80% وكل مهاراتك +10%', { poison: 0.80, skill: 0.10 }),
      ] },
    ],
    archer: [
      { id: 'r_snipe', ar: 'فرع القنص', icon: '🎯', nodes: [
        TN('r_snipe1', 'عين الصقر', '🦅', 3, null, '+2.5% فرصة ضربة حرجة لكل رتبة', { crit: 0.025 }),
        TN('r_snipe2', 'سهم ملتهب', '🔥', 3, 'r_snipe1', '+12% ضرر السهم الناري لكل رتبة', { skills: { firearrow: 0.12 } }),
        TN('r_snipe3', 'قوة الذراع', '💪', 2, 'r_snipe2', '+3% هجوم لكل رتبة', { atk: 0.03 }),
        TN('r_snipe4', 'تركيز', '⏩', 2, 'r_snipe3', '-6% انتظار المهارات لكل رتبة', { cd: 0.06 }),
        TN('r_snipe5', 'سهم القدر', '🏹', 1, 'r_snipe4', 'قمة الفرع: +8% ضربة حرجة والسهم الناري +50%', { crit: 0.08, skills: { firearrow: 0.50 } }),
      ] },
      { id: 'r_rain', ar: 'فرع المطر والفخاخ', icon: '🌧️', nodes: [
        TN('r_rain1', 'مطر كثيف', '🌧️', 3, null, '+12% ضرر مطر السهام لكل رتبة', { skills: { arrowrain: 0.12 } }),
        TN('r_rain2', 'فخ محكم', '🪤', 2, 'r_rain1', 'الفخ +15% ضرر وإبطاؤه أطول +20% لكل رتبة', { skills: { trap: 0.15 }, slowDur: 0.20 }),
        TN('r_rain3', 'خفة الصياد', '👟', 2, 'r_rain2', '+4% سرعة حركة و+3% حياة لكل رتبة', { move: 0.04, hp: 0.03 }),
        TN('r_rain4', 'قفزة رشيقة', '🤸', 2, 'r_rain3', '-8% انتظار المهارات لكل رتبة', { cd: 0.08 }),
        TN('r_rain5', 'عاصفة السهام', '🌪️', 1, 'r_rain4', 'قمة الفرع: مطر السهام +60% وكل مهاراتك +10%', { skills: { arrowrain: 0.60 }, skill: 0.10 }),
      ] },
    ],
    shaman: [
      { id: 's_heal', ar: 'فرع العلاج', icon: '💚', nodes: [
        TN('s_heal1', 'يد شافية', '💚', 3, null, '+12% قوة العلاج لكل رتبة', { heal: 0.12 }),
        TN('s_heal2', 'مانا الروح', '🔵', 3, 's_heal1', '+6% مانا قصوى لكل رتبة', { mp: 0.06 }),
        TN('s_heal3', 'إحياء سريع', '🕊️', 2, 's_heal2', '-8% انتظار المهارات لكل رتبة', { cd: 0.08 }),
        TN('s_heal4', 'بركة الحياة', '❤️', 2, 's_heal3', '+5% حياة قصوى و+10% علاج لكل رتبة', { hp: 0.05, heal: 0.10 }),
        TN('s_heal5', 'نور الحياة', '🌟', 1, 's_heal4', 'قمة الفرع: العلاج +50% والمُحيا يرجع بـ80% حياة', { heal: 0.50, reviveFrac: 0.30 }),
      ] },
      { id: 's_bless', ar: 'فرع البركات', icon: '🔺', nodes: [
        TN('s_bless1', 'بركة أقوى', '🔺', 3, null, 'بفاتك أقوى +8% لكل رتبة', { buffPow: 0.08 }),
        TN('s_bless2', 'بركة أطول', '⏳', 2, 's_bless1', 'مدة بفاتك +20% لكل رتبة', { buffDur: 0.20 }),
        TN('s_bless3', 'روح قتالية', '💪', 2, 's_bless2', '+4% هجوم لكل رتبة', { atk: 0.04 }),
        TN('s_bless4', 'حماية الأرواح', '🔷', 2, 's_bless3', '+4% دفاع لكل رتبة', { def: 0.04 }),
        TN('s_bless5', 'بركة الأسلاف', '👑', 1, 's_bless4', 'قمة الفرع: بفاتك أقوى +25% وأطول +50%', { buffPow: 0.25, buffDur: 0.50 }),
      ] },
    ],
  };
  // ---------- distributable attributes (stats) ----------
  // 3 points per level (3 at level 1, +3 each level-up). Per-point base
  // effects below are multiplied by the class statScale: warrior gains most
  // from vitality/strength, mage from intelligence, assassin/archer agility,
  // shaman intelligence+vitality.
  const STATS = {
    pointsPerLevel: 3,
    attrs: [
      { id:'vit', ar:'الحيوية', icon:'❤️', desc:'تزيد الحياة القصوى ودفاعًا بسيطًا', hp:12, def:0.15 },
      { id:'str', ar:'القوة', icon:'💪', desc:'تزيد الهجوم الجسدي', atk:1.6 },
      { id:'int', ar:'الذكاء', icon:'🧠', desc:'يزيد الهجوم السحري والمانا وقوة العلاج', matk:1.8, mp:6, heal:0.004 },
      { id:'agi', ar:'الرشاقة', icon:'🍃', desc:'تزيد فرصة الضربة الحرجة وسرعة الحركة', crit:0.0025, move:0.0015 },
    ],
    critCap: 0.25, moveCap: 0.18, // caps on the agility-derived bonuses
  };
  function statPointsForLevel(level) { return STATS.pointsPerLevel * Math.max(1, Math.floor(+level) || 1); }
  function statResetCost(level, spent) { return spent > 0 ? 150 + Math.max(1, Math.floor(+level) || 1) * 20 + spent * 10 : 0; }
  function talentPointsForLevel(level) { return Math.max(0, (Math.floor(+level) || 1) - 1); }
  function talentResetCost(level, spent) { return spent > 0 ? 200 + Math.max(1, Math.floor(+level) || 1) * 15 + spent * 20 : 0; }
  function talentNode(cls, id) {
    for (const b of TALENTS[cls] || []) for (const n of b.nodes) if (n.id === id) return n;
    return null;
  }

  const MONSTERS = {
    dog: { ar: 'كلب بري', lvl: [1, 4], hp: 55, atk: 7, def: 1, xp: 14, gold: [2, 8], speed: 95, color: '#a98a68', size: 16, meat: 0.25 },
    wolf: { ar: 'ذئب', lvl: [4, 8], hp: 110, atk: 12, def: 2, xp: 30, gold: [5, 15], speed: 120, color: '#7d8791', size: 18, meat: 0.3 },
    boar: { ar: 'خنزير بري', lvl: [6, 11], hp: 170, atk: 15, def: 4, xp: 46, gold: [7, 20], speed: 90, color: '#8a5a44', size: 21, meat: 0.65 },
    bear: { ar: 'دب', lvl: [11, 16], hp: 320, atk: 24, def: 7, xp: 95, gold: [14, 38], speed: 85, color: '#5d4230', size: 27, meat: 0.7 },
    bandit: { ar: 'قاطع طريق', lvl: [14, 19], hp: 300, atk: 30, def: 6, xp: 125, gold: [25, 70], speed: 115, color: '#6e3b3b', size: 19, meat: 0 },
    blackwolf: { ar: 'ذئب أسود', lvl: [17, 21], hp: 460, atk: 38, def: 9, xp: 180, gold: [35, 90], speed: 135, color: '#26262e', size: 21, meat: 0.4 },
    eagle: { ar: 'نسر بري', lvl: [12, 18], hp: 240, atk: 27, def: 4, xp: 110, gold: [18, 50], speed: 165, color: '#4a3a28', size: 20, flying: true, meat: 0.2 },
    tiger: { ar: 'نمر', lvl: [21, 27], hp: 650, atk: 48, def: 12, xp: 280, gold: [55, 140], speed: 140, color: '#d98a2b', size: 24, meat: 0.5 },
    darkbandit: { ar: 'زعيم قطاع الطرق', lvl: [26, 33], hp: 980, atk: 62, def: 15, xp: 460, gold: [110, 280], speed: 120, color: '#3b2438', size: 21, meat: 0 },
    cavebat: { ar: 'خفاش الكهف', lvl: [23, 30], hp: 520, atk: 52, def: 10, xp: 340, gold: [70, 180], speed: 175, color: '#3a3350', size: 18, flying: true, meat: 0.1 },
    golem: { ar: 'عملاق صخري', lvl: [30, 35], hp: 1600, atk: 78, def: 24, xp: 750, gold: [180, 450], speed: 65, color: '#6b6f66', size: 34, meat: 0 },
    // Blue Kingdom (snow)
    snowdog: { ar: 'كلب ثلجي', lvl: [1, 4], hp: 58, atk: 7, def: 1, xp: 15, gold: [2, 9], speed: 98, color: '#dfe8ee', size: 16, meat: 0.25 },
    snowwolf: { ar: 'ذئب الثلج', lvl: [4, 8], hp: 115, atk: 13, def: 2, xp: 32, gold: [5, 16], speed: 124, color: '#b9c9d6', size: 18, meat: 0.3 },
    icetusk: { ar: 'خنزير الناب الجليدي', lvl: [6, 11], hp: 178, atk: 16, def: 4, xp: 48, gold: [7, 21], speed: 90, color: '#8fa8b8', size: 21, meat: 0.65 },
    polarbear: { ar: 'دب قطبي', lvl: [11, 16], hp: 340, atk: 25, def: 8, xp: 100, gold: [15, 40], speed: 86, color: '#eef3f6', size: 28, meat: 0.7 },
    frostbandit: { ar: 'قاطع طريق الصقيع', lvl: [14, 19], hp: 310, atk: 31, def: 6, xp: 130, gold: [26, 72], speed: 115, color: '#3d5a73', size: 19, meat: 0 },
    whitewolf: { ar: 'ذئب أبيض', lvl: [17, 21], hp: 480, atk: 39, def: 9, xp: 188, gold: [36, 94], speed: 138, color: '#f4f8fa', size: 21, meat: 0.4 },
    snowowl: { ar: 'بومة الثلج', lvl: [12, 18], hp: 250, atk: 28, def: 4, xp: 115, gold: [18, 52], speed: 168, color: '#cfdce6', size: 20, flying: true, meat: 0.2 },
    whitetiger: { ar: 'نمر أبيض', lvl: [21, 27], hp: 680, atk: 50, def: 12, xp: 292, gold: [58, 146], speed: 142, color: '#e8eef2', size: 24, meat: 0.5 },
    frostlord: { ar: 'زعيم قطاع الصقيع', lvl: [26, 33], hp: 1020, atk: 64, def: 15, xp: 480, gold: [115, 290], speed: 120, color: '#27435c', size: 21, meat: 0 },
    icebat: { ar: 'خفاش الجليد', lvl: [23, 30], hp: 540, atk: 54, def: 10, xp: 354, gold: [72, 186], speed: 178, color: '#5a7d99', size: 18, flying: true, meat: 0.1 },
    icegolem: { ar: 'عملاق جليدي', lvl: [30, 35], hp: 1680, atk: 80, def: 25, xp: 780, gold: [188, 468], speed: 64, color: '#a9c8dc', size: 34, meat: 0 },
    // Yellow Kingdom (desert)
    jackal: { ar: 'ابن آوى الصحراء', lvl: [1, 4], hp: 54, atk: 7, def: 1, xp: 14, gold: [2, 8], speed: 112, color: '#c2a06b', size: 16, meat: 0.25 },
    scorpion: { ar: 'عقرب الرمال', lvl: [4, 8], hp: 105, atk: 14, def: 3, xp: 32, gold: [6, 17], speed: 104, color: '#a8762e', size: 18, meat: 0.1 },
    warthog: { ar: 'خنزير الواحة', lvl: [6, 11], hp: 172, atk: 15, def: 4, xp: 47, gold: [7, 20], speed: 94, color: '#9a7a58', size: 21, meat: 0.65 },
    hyena: { ar: 'ضبع الكثبان', lvl: [11, 16], hp: 315, atk: 26, def: 6, xp: 98, gold: [15, 39], speed: 128, color: '#b08d57', size: 22, meat: 0.45 },
    desertbandit: { ar: 'قاطع طريق الصحراء', lvl: [14, 19], hp: 305, atk: 31, def: 6, xp: 128, gold: [27, 74], speed: 118, color: '#7a5a2e', size: 19, meat: 0 },
    blackscorpion: { ar: 'عقرب أسود', lvl: [17, 21], hp: 470, atk: 40, def: 10, xp: 186, gold: [37, 95], speed: 110, color: '#2b2118', size: 22, meat: 0.1 },
    falcon: { ar: 'صقر الصحراء', lvl: [12, 18], hp: 238, atk: 28, def: 4, xp: 112, gold: [18, 51], speed: 185, color: '#8a6a3a', size: 19, flying: true, meat: 0.2 },
    lion: { ar: 'أسد الكثبان', lvl: [21, 27], hp: 690, atk: 51, def: 12, xp: 295, gold: [60, 150], speed: 136, color: '#d9a84e', size: 25, meat: 0.55 },
    dunelord: { ar: 'زعيم قطاع الكثبان', lvl: [26, 33], hp: 1000, atk: 63, def: 15, xp: 472, gold: [112, 285], speed: 122, color: '#5c4322', size: 21, meat: 0 },
    vulture: { ar: 'نسر الرمال', lvl: [23, 30], hp: 530, atk: 53, def: 10, xp: 348, gold: [71, 184], speed: 180, color: '#6e5a44', size: 20, flying: true, meat: 0.15 },
    sandgolem: { ar: 'عملاق رملي', lvl: [30, 35], hp: 1650, atk: 79, def: 24, xp: 768, gold: [184, 460], speed: 66, color: '#c9a86a', size: 34, meat: 0 },
    // Cave dwellers + bosses
    cave_spider: { ar: 'عنكبوت الكهف', lvl: [24, 31], hp: 720, atk: 58, def: 12, xp: 420, gold: [90, 220], speed: 150, color: '#3a2b4a', size: 24, meat: 0.1 },
    cave_wraith: { ar: 'شبح الكهف', lvl: [27, 34], hp: 860, atk: 68, def: 14, xp: 560, gold: [130, 320], speed: 140, color: '#6a7a8a', size: 22, flying: true, meat: 0 },
    red_cave_boss: { ar: 'زعيم كهف الحمراء', lvl: [34, 35], hp: 4200, atk: 105, def: 30, xp: 2600, gold: [900, 1800], speed: 95, color: '#7a1a1a', size: 44, boss: true, meat: 0 },
    ice_cave_boss: { ar: 'زعيم كهف الجليد', lvl: [34, 35], hp: 4400, atk: 108, def: 32, xp: 2700, gold: [950, 1900], speed: 92, color: '#2456a3', size: 44, boss: true, meat: 0 },
    dune_cave_boss: { ar: 'زعيم مغارة الكثبان', lvl: [34, 35], hp: 4300, atk: 106, def: 31, xp: 2650, gold: [920, 1850], speed: 94, color: '#8f6a10', size: 44, boss: true, meat: 0 },
  };
  const FISH = [
    { id: 'minnow', ar: 'سمكة صغيرة', rarity: 'common', weight: 50, price: 4 },
    { id: 'carp', ar: 'شبوط', rarity: 'uncommon', weight: 27, price: 12 },
    { id: 'trout', ar: 'تروتة', rarity: 'rare', weight: 14, price: 32 },
    { id: 'koi', ar: 'كوي ذهبي', rarity: 'epic', weight: 7, price: 95 },
    { id: 'spirit', ar: 'سمكة روحية متوهجة', rarity: 'legendary', weight: 2, price: 320 },
  ];
  const RECIPES = [
    { id: 'grilled_fish', ar: 'سمك مشوي', needs: { fish_any: 1 }, buff: 'atk', mult: 1.12, dur: 180, hunger: 35 },
    { id: 'fish_soup', ar: 'شوربة سمك بالأعشاب', needs: { fish_any: 1, herb: 1 }, buff: 'def', mult: 1.18, dur: 240, hunger: 50 },
    { id: 'roast_meat', ar: 'لحم مشوي', needs: { meat: 1 }, buff: 'atk', mult: 1.18, dur: 240, hunger: 60 },
    { id: 'herb_stew', ar: 'يخنة أعشاب ولحم', needs: { meat: 1, herb: 2 }, buff: 'speed', mult: 1.15, dur: 300, hunger: 80 },
  ];
  const HORSES = [
    { id: 'brown', ar: 'حصان بني', price: 450, speedMult: 1.55, color: '#7a4a2a', skillAr: 'تحمل الطرق', skill: 'endurance' },
    { id: 'white', ar: 'حصان أبيض', price: 1400, speedMult: 1.75, color: '#e8e4da', skillAr: 'عدو الريح', skill: 'speed' },
    { id: 'war', ar: 'حصان حرب مدرع', price: 4000, speedMult: 1.85, color: '#33333c', skillAr: 'هجوم الراكب', skill: 'mountedAtk' },
    { id: 'golden', ar: 'حصان ذهبي', price: 10000, speedMult: 2.05, color: '#c9972f', skillAr: 'قفزة ذهبية', skill: 'jump' },
  ];
  const FLYING_MOUNTS = [
    { id: 'crane', ar: 'كركي أبيض', price: 8000, speedMult: 2.3, color: '#eef2f5' },
    { id: 'phoenix', ar: 'طائر أحمر مهيب', price: 24000, speedMult: 2.7, color: '#c23b2a' },
  ];
  const PETS = [
    { id: 'tinydragon', ar: 'تنين صغير', price: 1600, buff: 'atk', mult: 1.1, petAtk: 14, color: '#4aa3ff' },
    { id: 'songbird', ar: 'عصفور مغرد', price: 1000, buff: 'speed', mult: 1.08, petAtk: 8, color: '#ffb52e' },
    { id: 'foxkit', ar: 'ثعلب صغير', price: 2800, buff: 'def', mult: 1.12, petAtk: 18, color: '#d97b2b' },
  ];
  const SHOPS = {
    blacksmith: { ar: 'الحداد', service: 'upgrade' },
    warehouse: { ar: 'المستودع', service: 'warehouse' },
    general: { ar: 'المتجر العام', items: [
      { kind: 'potion_hp', ar: 'جرعة صحة', price: 30 }, { kind: 'potion_mp', ar: 'جرعة مانا', price: 30 },
      { kind: 'herb', ar: 'أعشاب', price: 10 }, { kind: 'bait', ar: 'طُعم صيد', price: 3 }, { kind: 'rod', ar: 'صنارة صيد', price: 150 }] },
    stable: { ar: 'الإسطبل', service: 'mounts' },
    potions: { ar: 'بائع الجرعات', items: [
      { kind: 'potion_hp', ar: 'جرعة صحة', price: 30 }, { kind: 'potion_mp', ar: 'جرعة مانا', price: 30 },
      { kind: 'potion_hp_l', ar: 'جرعة صحة كبيرة', price: 90 }] },
    armor: { ar: 'بائع الدروع', service: 'armor' },
  };

  // Economy: one shared source of truth for client display + server enforcement.
  // Gold is intentionally scarce: faucets are chance-based/scaled, NPC buyback is
  // far below shop price, and the big sinks (upgrade/repair/mounts/market tax) burn gold.
  const ECONOMY = {
    startingGold: 100, goldCap: 10000000,
    monsterGoldChance: 0.42, humanoidGoldChance: 0.75, bossGoldChance: 1,
    monsterGoldMult: 0.45, bossGoldMult: 0.55,
    stoneGold: [35, 85], stoneGoldPerLevel: 2,
    weaponDropChance: 0.10, armorDropChance: 0.045, herbDropChance: 0.18,
    sellRatios: { consumable: 0.25, material: 0.5, fish: 0.7, food: 0.4, gear: 0.3 },
    npcSellCap: 25000, stackCap: 999, sellQtyCap: 99,
    marketTaxPct: 8, marketListingFeePct: 2, marketDays: 7,
    marketMaxPrice: 1000000, marketMaxListingsPerChar: 20, marketPriceCapMult: 30,
    armorShopFeePct: 15, warehouseBaseSlots: 30, warehouseMaxSlots: 100,
    dailyFaucetSoftCapBase: 1200, dailyFaucetSoftCapPerLevel: 120, dailyFaucetFloorMult: 0.2,
  };
  const FIXED_ITEM_VALUES = { potion_hp: 30, potion_mp: 30, potion_hp_l: 90, herb: 10, bait: 3, rod: 150, meat: 12, food: 35 };
  function rarityMult(id) { const r = RARITIES.find(x => x.id === id); return r ? r.mult : 1; }
  function canonicalItemValue(item) {
    if (!item || typeof item !== 'object') return 1;
    if (item.kind === 'fish') { const f = FISH.find(x => x.id === item.fishId); return f ? f.price : 4; }
    if (item.kind === 'weapon') return Math.max(1, Math.round(Math.max(1, +item.atk || 1) * 5 * rarityMult(item.rarity) * (1 + Math.max(0, +item.plus || 0) * 0.4)));
    if (item.kind === 'armor') return Math.max(1, Math.round(Math.max(1, +item.def || 1) * 8 * rarityMult(item.rarity) * (1 + Math.max(0, +item.plus || 0) * 0.4)));
    return FIXED_ITEM_VALUES[item.kind] || 5;
  }
  function npcSellValue(item) {
    if (!item) return 0;
    const qty = Math.max(1, Math.min(ECONOMY.sellQtyCap, Math.floor(+item.qty || 1)));
    const ratio = item.kind === 'fish' ? ECONOMY.sellRatios.fish
      : (item.kind === 'weapon' || item.kind === 'armor') ? ECONOMY.sellRatios.gear
      : item.kind === 'food' ? ECONOMY.sellRatios.food
      : (item.kind === 'meat' || item.kind === 'herb') ? ECONOMY.sellRatios.material
      : ECONOMY.sellRatios.consumable;
    return Math.min(ECONOMY.npcSellCap, Math.max(1, Math.floor(canonicalItemValue(item) * ratio)) * qty);
  }
  function upgradeCost(item) {
    if (!item) return 0;
    return Math.ceil(30 * Math.pow(1.7, Math.max(0, +item.plus || 0)) * rarityMult(item.rarity) * (1 + Math.max(0, +item.atk || 0) / 100));
  }
  function repairCost(item) {
    if (!item || (item.kind !== 'weapon' && item.kind !== 'armor')) return 0;
    const max = Math.max(1, +item.maxDurability || 100);
    const cur = item.durability == null ? max : Math.max(0, +item.durability || 0);
    const missing = Math.max(0, max - cur);
    return missing ? Math.ceil(missing * 0.45 * rarityMult(item.rarity) * (1 + Math.max(0, +item.plus || 0) * 0.25)) : 0;
  }
  function travelFee(level, to) { return to === 'war' ? 25 + Math.max(1, +level || 1) : 15 + Math.max(1, +level || 1); }
  function caveFee(level) { return 10 + Math.floor(Math.max(1, +level || 1) / 2); }
  function warehouseExpandCost(capacity) { return 250 * (1 + Math.max(0, Math.floor((capacity - ECONOMY.warehouseBaseSlots) / 10))); }
  function buildings(cx, cy, s) {
    // Expanded village districts (v3.2): services form a wide inner ring around
    // a much larger plaza; residential houses occupy outer east/west/north/south
    // quarters. Starter maps use s=1 (1720-unit village diameter); second maps
    // reuse the same readable districts at s=0.82.
    const B = (type, x, y, w, h) => ({ type, x: cx + x * s, y: cy + y * s, w: Math.round(w * Math.min(1, s + 0.08)), h: Math.round(h * Math.min(1, s + 0.08)) });
    return [
      B('blacksmith', -470, -300, 175, 128),
      B('warehouse', 470, -300, 175, 128),
      B('general', -585, 35, 175, 128),
      B('armor', 585, 35, 175, 128),
      B('potions', -375, 445, 165, 122),
      B('stable', 375, 445, 195, 132),
      // north residential quarter
      B('house', -760, -500, 145, 110), B('house', -500, -575, 135, 104),
      B('house', 500, -575, 135, 104), B('house', 760, -500, 145, 110),
      // east / west residential quarters
      B('house', -790, -150, 140, 106), B('house', 790, -150, 140, 106),
      B('house', -800, 245, 145, 110), B('house', 800, 245, 145, 110),
      // south garden quarter (kept clear of the river on starter maps)
      B('house', -650, 560, 140, 106), B('house', 650, 560, 140, 106),
      B('house', -190, 625, 132, 100), B('house', 190, 625, 132, 100),
    ];
  }
  const MAPS = {
    map1: {
      id: 'map1', ar: 'حقول المملكة الحمراء', levels: '1-20', w: 2600, h: 2600,
      village: { x: 1300, y: 1300, r: 860 }, safe: { x: 1300, y: 1300, r: 360 },
      spawn: { x: 1300, y: 1490 },
      gates: [{ ar: 'البوابة الشمالية', x: 1300, y: 465 }, { ar: 'البوابة الجنوبية', x: 1300, y: 1975 }],
      buildings: buildings(1300, 1300, 1),
      waters: [
        { type: 'river', pts: [[0, 2050], [500, 1980], [950, 2080], [1300, 2000], [1750, 2100], [2200, 2020], [2600, 2080]], width: 90 },
        { type: 'lake', x: 430, y: 480, rx: 260, ry: 170 },
        { type: 'lake', x: 2180, y: 560, rx: 300, ry: 190 },
        { type: 'pond', x: 520, y: 1650, rx: 130, ry: 85 },
        { type: 'pond', x: 2150, y: 1600, rx: 150, ry: 95 },
        { type: 'waterfall', x: 2180, y: 330 },
      ],
      bridges: [{ x: 1300, y: 2010, w: 90, h: 170 }, { x: 620, y: 2010, w: 80, h: 160 }],
      docks: [{ x: 430, y: 650 }, { x: 2180, y: 760 }, { x: 1300, y: 1930 }, { x: 520, y: 1745 }],
      campfires: [{ x: 1610, y: 1585 }, { x: 500, y: 760 }, { x: 2100, y: 860 }],
      stones: [{ x: 415, y: 805 }, { x: 2190, y: 835 }, { x: 600, y: 1910 }, { x: 2055, y: 1905 }, { x: 1300, y: 350 }],
      portal: { x: 1300, y: 240, ar: 'طريق الخريطة الثانية (لفل 20-35)', to: 'map2', tx: 1300, ty: 2260 },
      spawns: [
        { type: 'dog', count: 14, area: [250, 800, 2350, 1150] }, { type: 'dog', count: 10, area: [250, 1500, 2350, 1900] },
        { type: 'wolf', count: 12, area: [150, 250, 1100, 900] }, { type: 'boar', count: 12, area: [1500, 250, 2450, 950] },
        { type: 'bear', count: 8, area: [150, 1450, 900, 2350] }, { type: 'bandit', count: 8, area: [1700, 1400, 2450, 2350] },
        { type: 'blackwolf', count: 6, area: [900, 100, 1700, 550] }, { type: 'eagle', count: 5, area: [300, 200, 2300, 900] },
      ],
      treeSeed: 12345, treeCount: 260,
    },
    map2: {
      id: 'map2', ar: 'غابات المملكة الحمراء العميقة', levels: '20-35', w: 2600, h: 2600,
      village: { x: 1300, y: 1980, r: 705 }, safe: { x: 1300, y: 1980, r: 295 },
      spawn: { x: 1300, y: 2135 },
      gates: [{ ar: 'بوابة القرية الثانية', x: 1300, y: 1295 }],
      buildings: buildings(1300, 1980, 0.82),
      waters: [
        { type: 'river', pts: [[0, 900], [600, 820], [1200, 930], [1800, 850], [2600, 920]], width: 80 },
        { type: 'lake', x: 480, y: 1300, rx: 240, ry: 160 }, { type: 'pond', x: 2150, y: 1250, rx: 150, ry: 100 },
        { type: 'waterfall', x: 480, y: 1080 },
      ],
      bridges: [{ x: 1300, y: 900, w: 90, h: 170 }],
      docks: [{ x: 480, y: 1470 }, { x: 1300, y: 1010 }],
      campfires: [{ x: 1560, y: 2110 }, { x: 600, y: 1550 }],
      stones: [{ x: 600, y: 650 }, { x: 2000, y: 620 }, { x: 1300, y: 520 }, { x: 350, y: 1750 }, { x: 2250, y: 1700 }],
      portal: { x: 1300, y: 2420, ar: 'العودة للخريطة الأولى', to: 'map1', tx: 1300, ty: 360 },
      cave: { x: 1300, y: 180, ar: 'مدخل الكهف' },
      spawns: [
        { type: 'tiger', count: 12, area: [200, 1000, 2400, 1500] }, { type: 'darkbandit', count: 10, area: [1500, 350, 2450, 1100] },
        { type: 'cavebat', count: 8, area: [700, 120, 1900, 700] }, { type: 'golem', count: 5, area: [250, 250, 1100, 800] },
        { type: 'blackwolf', count: 8, area: [200, 1450, 1000, 1900] }, { type: 'eagle', count: 6, area: [300, 300, 2300, 1000] },
      ],
      treeSeed: 98765, treeCount: 420,
    },
  };
  // ---------- kingdoms: same systems, different terrain ----------
  const KINGDOMS = {
    red: { id: 'red', ar: 'المملكة الحمراء', terrain: 'green', terrainAr: 'حقول خضراء وأنهار وبحيرات',
      color: '#c23b2a', roof: '#a32626', roofDark: '#7a1a1a', banner: '#c23b2a', maps: ['map1', 'map2'] },
    blue: { id: 'blue', ar: 'المملكة الزرقاء', terrain: 'snow', terrainAr: 'غابات صنوبر وثلج وبحيرة متجمدة',
      color: '#2e6ea8', roof: '#2456a3', roofDark: '#183a73', banner: '#2e6ea8', maps: ['blue1', 'blue2'] },
    yellow: { id: 'yellow', ar: 'المملكة الصفراء', terrain: 'desert', terrainAr: 'صحراء ذهبية وكثبان وواحة',
      color: '#d9a51f', roof: '#c9971f', roofDark: '#8f6a10', banner: '#e0b32e', maps: ['yellow1', 'yellow2'] },
  };
  Object.assign(MAPS.map1, { kingdom: 'red', terrain: 'green', stoneWave: ['wolf', 'boar', 'blackwolf'] });
  Object.assign(MAPS.map2, { kingdom: 'red', terrain: 'green', stoneWave: ['tiger', 'cavebat', 'darkbandit'] });
  // Blue/Yellow reuse the proven village/service layout (wide village, golden safe
  // ring, 6 shops, 2 gates on map 1) with their own terrain, waters, docks,
  // stones, campfires, spawns and portals.
  function cloneMap(src, id, over) {
    const m = JSON.parse(JSON.stringify(MAPS[src]));
    Object.assign(m, over, { id }); MAPS[id] = m; return m;
  }
  cloneMap('map1', 'blue1', {
    ar: 'ثلوج المملكة الزرقاء', kingdom: 'blue', terrain: 'snow',
    waters: [
      { type: 'river', pts: [[0, 2050], [500, 1980], [950, 2080], [1300, 2000], [1750, 2100], [2200, 2020], [2600, 2080]], width: 90 },
      { type: 'frozenlake', x: 430, y: 480, rx: 280, ry: 185 },
      { type: 'frozenlake', x: 2180, y: 560, rx: 310, ry: 200 },
      { type: 'pond', x: 520, y: 1650, rx: 130, ry: 85 },
      { type: 'pond', x: 2150, y: 1600, rx: 150, ry: 95 },
      { type: 'waterfall', x: 2180, y: 320 },
    ],
    docks: [{ x: 430, y: 675 }, { x: 2180, y: 775 }, { x: 1300, y: 1930 }, { x: 520, y: 1745 }],
    campfires: [{ x: 1610, y: 1585 }, { x: 500, y: 790 }, { x: 2100, y: 900 }],
    stones: [{ x: 405, y: 825 }, { x: 2205, y: 855 }, { x: 615, y: 1920 }, { x: 2035, y: 1895 }, { x: 1300, y: 350 }],
    portal: { x: 1300, y: 240, ar: 'طريق غابات الصنوبر (لفل 20-35)', to: 'blue2', tx: 1300, ty: 2260 },
    spawns: [
      { type: 'snowdog', count: 14, area: [250, 800, 2350, 1150] }, { type: 'snowdog', count: 10, area: [250, 1500, 2350, 1900] },
      { type: 'snowwolf', count: 12, area: [150, 250, 1100, 900] }, { type: 'icetusk', count: 12, area: [1500, 250, 2450, 950] },
      { type: 'polarbear', count: 8, area: [150, 1450, 900, 2350] }, { type: 'frostbandit', count: 8, area: [1700, 1400, 2450, 2350] },
      { type: 'whitewolf', count: 6, area: [900, 100, 1700, 550] }, { type: 'snowowl', count: 5, area: [300, 200, 2300, 900] },
    ],
    stoneWave: ['snowwolf', 'icetusk', 'whitewolf'], treeSeed: 24680, treeCount: 360,
  });
  cloneMap('map2', 'blue2', {
    ar: 'غابات الصنوبر العميقة', kingdom: 'blue', terrain: 'snow',
    waters: [
      { type: 'river', pts: [[0, 900], [600, 820], [1200, 930], [1800, 850], [2600, 920]], width: 80 },
      { type: 'frozenlake', x: 480, y: 1300, rx: 260, ry: 175 }, { type: 'pond', x: 2150, y: 1250, rx: 150, ry: 100 },
      { type: 'waterfall', x: 480, y: 1060 },
    ],
    docks: [{ x: 480, y: 1490 }, { x: 1300, y: 1010 }],
    campfires: [{ x: 1560, y: 2110 }, { x: 620, y: 1560 }],
    stones: [{ x: 620, y: 640 }, { x: 1980, y: 630 }, { x: 1300, y: 520 }, { x: 360, y: 1740 }, { x: 2240, y: 1690 }],
    portal: { x: 1300, y: 2420, ar: 'العودة لثلوج المملكة الزرقاء', to: 'blue1', tx: 1300, ty: 360 },
    cave: { x: 1300, y: 180, ar: 'مدخل كهف الجليد' },
    spawns: [
      { type: 'whitetiger', count: 12, area: [200, 1000, 2400, 1500] }, { type: 'frostlord', count: 10, area: [1500, 350, 2450, 1100] },
      { type: 'icebat', count: 8, area: [700, 120, 1900, 700] }, { type: 'icegolem', count: 5, area: [250, 250, 1100, 800] },
      { type: 'whitewolf', count: 8, area: [200, 1450, 1000, 1900] }, { type: 'snowowl', count: 6, area: [300, 300, 2300, 1000] },
    ],
    stoneWave: ['whitetiger', 'icebat', 'frostlord'], treeSeed: 13579, treeCount: 520,
  });
  cloneMap('map1', 'yellow1', {
    ar: 'كثبان المملكة الصفراء', kingdom: 'yellow', terrain: 'desert',
    waters: [
      { type: 'river', pts: [[0, 2050], [500, 1980], [950, 2080], [1300, 2000], [1750, 2100], [2200, 2020], [2600, 2080]], width: 74 },
      { type: 'oasis', x: 430, y: 480, rx: 270, ry: 180 },
      { type: 'oasis', x: 2180, y: 560, rx: 300, ry: 195 },
      { type: 'pond', x: 520, y: 1650, rx: 120, ry: 80 },
      { type: 'pond', x: 2150, y: 1600, rx: 140, ry: 90 },
      { type: 'waterfall', x: 2180, y: 335 },
    ],
    docks: [{ x: 430, y: 670 }, { x: 2180, y: 765 }, { x: 1300, y: 1930 }, { x: 520, y: 1740 }],
    campfires: [{ x: 1610, y: 1585 }, { x: 510, y: 780 }, { x: 2110, y: 890 }],
    stones: [{ x: 425, y: 815 }, { x: 2185, y: 845 }, { x: 605, y: 1915 }, { x: 2045, y: 1900 }, { x: 1300, y: 350 }],
    portal: { x: 1300, y: 240, ar: 'طريق الكثبان العميقة (لفل 20-35)', to: 'yellow2', tx: 1300, ty: 2260 },
    spawns: [
      { type: 'jackal', count: 14, area: [250, 800, 2350, 1150] }, { type: 'jackal', count: 10, area: [250, 1500, 2350, 1900] },
      { type: 'scorpion', count: 12, area: [150, 250, 1100, 900] }, { type: 'warthog', count: 12, area: [1500, 250, 2450, 950] },
      { type: 'hyena', count: 8, area: [150, 1450, 900, 2350] }, { type: 'desertbandit', count: 8, area: [1700, 1400, 2450, 2350] },
      { type: 'blackscorpion', count: 6, area: [900, 100, 1700, 550] }, { type: 'falcon', count: 5, area: [300, 200, 2300, 900] },
    ],
    stoneWave: ['scorpion', 'warthog', 'blackscorpion'], treeSeed: 97531, treeCount: 150,
  });
  cloneMap('map2', 'yellow2', {
    ar: 'الكثبان العميقة والواحة الكبيرة', kingdom: 'yellow', terrain: 'desert',
    waters: [
      { type: 'river', pts: [[0, 900], [600, 820], [1200, 930], [1800, 850], [2600, 920]], width: 70 },
      { type: 'oasis', x: 480, y: 1300, rx: 270, ry: 180 }, { type: 'pond', x: 2150, y: 1250, rx: 145, ry: 95 },
      { type: 'waterfall', x: 480, y: 1075 },
    ],
    docks: [{ x: 480, y: 1495 }, { x: 1300, y: 1010 }],
    campfires: [{ x: 1560, y: 2110 }, { x: 610, y: 1555 }],
    stones: [{ x: 610, y: 645 }, { x: 1990, y: 625 }, { x: 1300, y: 520 }, { x: 355, y: 1745 }, { x: 2245, y: 1695 }],
    portal: { x: 1300, y: 2420, ar: 'العودة لكثبان المملكة الصفراء', to: 'yellow1', tx: 1300, ty: 360 },
    cave: { x: 1300, y: 180, ar: 'مدخل مغارة الكثبان' },
    spawns: [
      { type: 'lion', count: 12, area: [200, 1000, 2400, 1500] }, { type: 'dunelord', count: 10, area: [1500, 350, 2450, 1100] },
      { type: 'vulture', count: 8, area: [700, 120, 1900, 700] }, { type: 'sandgolem', count: 5, area: [250, 250, 1100, 800] },
      { type: 'blackscorpion', count: 8, area: [200, 1450, 1000, 1900] }, { type: 'falcon', count: 6, area: [300, 300, 2300, 1000] },
    ],
    stoneWave: ['lion', 'vulture', 'dunelord'], treeSeed: 86420, treeCount: 190,
  });
  // ---------- caves (interior maps entered from map2 cave mouths) ----------
  function caveMap(id, kingdom, terrain, ar, backTo, spawns, bossType, seed) {
    MAPS[id] = { id, ar, levels: '24-35', w: 2000, h: 2000, kingdom, terrain, caveInterior: true,
      village: { x: 1000, y: 1780, r: 260 }, safe: { x: 1000, y: 1780, r: 170 }, spawn: { x: 1000, y: 1780 },
      gates: [], buildings: [], waters: [], bridges: [], docks: [],
      campfires: [{ x: 1120, y: 1780 }],
      stones: [{ x: 520, y: 1050 }, { x: 1480, y: 1050 }],
      portal: { x: 1000, y: 1930, ar: 'الخروج من الكهف', to: backTo, tx: 1300, ty: 330 },
      spawns: spawns.concat([{ type: bossType, count: 1, area: [980, 280, 1020, 320] }]),
      stoneWave: spawns.map(x => x.type), treeSeed: seed, treeCount: 0 };
  }
  caveMap('cave_red', 'red', 'cave', 'كهف المملكة الحمراء', 'map2', [
    { type: 'cavebat', count: 10, area: [250, 700, 1750, 1450] },
    { type: 'cave_spider', count: 10, area: [250, 450, 1750, 1100] },
    { type: 'cave_wraith', count: 6, area: [500, 250, 1500, 800] },
    { type: 'golem', count: 4, area: [300, 500, 1700, 1000] }], 'red_cave_boss', 111);
  caveMap('cave_blue', 'blue', 'icecave', 'كهف الجليد', 'blue2', [
    { type: 'icebat', count: 10, area: [250, 700, 1750, 1450] },
    { type: 'cave_spider', count: 8, area: [250, 450, 1750, 1100] },
    { type: 'cave_wraith', count: 6, area: [500, 250, 1500, 800] },
    { type: 'icegolem', count: 4, area: [300, 500, 1700, 1000] }], 'ice_cave_boss', 222);
  caveMap('cave_yellow', 'yellow', 'sandcave', 'مغارة الكثبان', 'yellow2', [
    { type: 'vulture', count: 8, area: [250, 700, 1750, 1450] },
    { type: 'cave_spider', count: 10, area: [250, 450, 1750, 1100] },
    { type: 'cave_wraith', count: 6, area: [500, 250, 1500, 800] },
    { type: 'sandgolem', count: 4, area: [300, 500, 1700, 1000] }], 'dune_cave_boss', 333);
  MAPS.map2.cave.to = 'cave_red'; MAPS.blue2.cave.to = 'cave_blue'; MAPS.yellow2.cave.to = 'cave_yellow';
  // ---------- Red Kingdom field: the full-scale map ----------
  // A character is ~115 units tall (1.83 m), so one metre is 63 units. The layout
  // below is written in metres from the village centre (x east, y south) and only
  // the map grows: character size, speeds, skill and attack ranges stay as they
  // are, so movement and combat feel exactly the same.
  // Blue/Yellow were cloned from the compact map1 above and keep it for now.
  const UNIT = 63, MID = 8000; // 16000 x 16000 units = 254 m
  const mx = m => Math.round(MID + m * UNIT), ml = m => Math.round(m * UNIT);
  const at = (x, y, more) => Object.assign({ x: mx(x), y: mx(y) }, more);
  // A hall is `bays` x 4 m wide and 8 m deep. `face` is the heading of its front
  // (0 = south, PI/2 = east); players use a service at `door`, in front of it.
  function hall(type, x, y, face, bays, storeys, more) {
    const b = at(x, y, { type, w: ml(bays * 4), h: ml(8), face, bays, storeys });
    b.door = { x: Math.round(b.x + Math.sin(face) * (b.h / 2 + 60)), y: Math.round(b.y + Math.cos(face) * (b.h / 2 + 60)) };
    return Object.assign(b, more);
  }
  const E = Math.PI / 2, W = -Math.PI / 2, N = Math.PI, S = 0;
  const pack = (type, count, x, y, rx, ry) => ({ type, count,
    area: [mx(x - (rx || 6)), mx(y - (ry || rx || 6)), mx(x + (rx || 6)), mx(y + (ry || rx || 6))] });
  const redGates = [at(-15, -62, { ar: 'البوابة الشمالية', face: S }), at(0, 62, { ar: 'البوابة الجنوبية', face: S }),
    at(-62, 0, { ar: 'البوابة الغربية', face: E }), at(62, 0, { ar: 'البوابة الشرقية', face: E })];
  Object.assign(MAPS.map1, {
    w: 16000, h: 16000, scaled: true, rev: 2, view: 5200, hills: 420,
    village: at(0, 0, { r: ml(60) }), safe: at(0, 0, { r: ml(27) }), spawn: at(0, 12),
    gates: redGates,
    buildings: [
      hall('house', 0, -22, S, 5, 2, { ar: 'دار الحكم', grand: true }),
      hall('blacksmith', -22, -11, E, 3, 1), hall('armor', -22, 11, E, 3, 1),
      hall('general', 22, -11, W, 3, 2), hall('potions', 22, 11, W, 3, 1),
      hall('warehouse', 23, -32, S, 4, 1), hall('stable', -16, 32, E, 3, 1),
      hall('house', 16, 33, W, 3, 2, { ar: 'النُّزُل' }),
      hall('house', -41, -10, S, 3, 1), hall('house', -41, 10, N, 3, 2),
      hall('house', 41, -10, S, 3, 2), hall('house', 41, 10, N, 3, 1),
    ],
    pagoda: at(-33, -32, { r: ml(4.6) }), pavilion: at(-33, 32, { r: ml(3.2) }),
    roads: [
      { w: ml(8), pts: [[0, 12], [0, 40], [0, 62], [1, 80], [-3, 98], [4, 116]] },
      { w: ml(6.5), pts: [[-11, -8], [-15, -24], [-15, -62], [-10, -82], [0, -98], [0, -110]] },
      { w: ml(6.5), pts: [[-12, 0], [-40, 0], [-62, 0], [-84, 5], [-118, 2]] },
      { w: ml(6.5), pts: [[12, 0], [40, 0], [62, 0], [86, -6], [118, -2]] },
      { w: ml(5), pts: [[-14, -48], [-22, -42], [-33, -38]] },
      { w: ml(5), pts: [[8, -12], [16, -25], [24, -26]] },
    ].map(r => ({ w: r.w, pts: r.pts.map(([x, y]) => [mx(x), mx(y)]) })),
    waters: [
      { type: 'river', width: ml(11), pts: [[-127, 84], [-85, 78], [-45, 86], [0, 80], [42, 86], [84, 79], [127, 84]].map(([x, y]) => [mx(x), mx(y)]) },
      at(-82, -78, { type: 'lake', rx: ml(22), ry: ml(14) }), at(84, -72, { type: 'lake', rx: ml(24), ry: ml(15) }),
      at(36, 34, { type: 'pond', rx: ml(8), ry: ml(5.5) }), at(-80, 36, { type: 'pond', rx: ml(11), ry: ml(7) }),
      at(84, 30, { type: 'pond', rx: ml(12), ry: ml(8) }), at(84, -88, { type: 'waterfall' }),
    ],
    bridges: [at(0.6, 80.5, { w: ml(6.5), h: ml(18) }), at(-66, 82, { w: ml(5), h: ml(18) })],
    docks: [at(36, 27.6), at(-82, -63), at(84, -56), at(12, 74), at(-80, 44)],
    campfires: [at(-8, 15), at(-76, -57), at(78, -50)],
    stones: [[-82, -34], [80, -36], [-94, 62], [72, 58], [102, 48], [-24, -92], [40, -94], [-52, -102],
      [-20, 108], [60, 110], [-86, 106], [112, -20]].map(([x, y]) => at(x, y)),
    portal: at(0, -110, { ar: 'طريق الخريطة الثانية (لفل 20-35)', to: 'map2', tx: 1300, ty: 2260 }),
    // monsters stand in packs with open ground between them
    spawns: [
      ...[[-30, -74], [6, -74], [-74, -12], [-76, 15], [74, -14], [72, 12], [-15, 69], [17, 69]].map(([x, y]) => pack('dog', 5, x, y, 6, 4)),
      ...[[-110, -40], [-94, -30], [-50, -78], [-44, -98], [-110, -106]].map(([x, y]) => pack('wolf', 6, x, y)),
      ...[[92, -26], [110, -44], [50, -74], [54, -98], [112, -102]].map(([x, y]) => pack('boar', 6, x, y)),
      ...[[-98, 102], [-62, 108], [-34, 98], [-108, 64], [-70, 62]].map(([x, y]) => pack('bear', 4, x, y)),
      ...[[34, 100], [66, 104], [98, 100], [106, 64]].map(([x, y]) => pack('bandit', 6, x, y)),
      ...[[-30, -108], [26, -108], [20, -88]].map(([x, y]) => pack('blackwolf', 5, x, y)),
      ...[[-72, -104], [72, -106], [0, -88]].map(([x, y]) => pack('eagle', 3, x, y, 9)),
    ],
    treeCount: 620,
  });
  MAPS.map2.portal.tx = mx(0); MAPS.map2.portal.ty = mx(-100);
  // Walls that stop walking: house footprints, the pagoda and the walls beside each
  // gate. Boxes carry a heading, `tall` is the height the camera must clear.
  const GATE = { half: ml(4.4), wall: ml(24), thick: ml(1) };
  MAPS.map1.solids = MAPS.map1.buildings.map(b => ({ x: b.x, y: b.y, hw: b.w / 2, hh: b.h / 2, a: b.face, tall: ml(b.storeys * 3.6 + 2.6) }))
    .concat([{ x: MAPS.map1.pagoda.x, y: MAPS.map1.pagoda.y, hw: ml(3.9), hh: ml(3.9), a: 0, tall: ml(15) }])
    .concat(...redGates.map(g => [-1, 1].map(k => { const off = k * (GATE.half + GATE.wall / 2);
      return { x: Math.round(g.x + Math.cos(g.face) * off), y: Math.round(g.y - Math.sin(g.face) * off),
        hw: GATE.wall / 2, hh: GATE.thick / 2, a: g.face, tall: ml(4.5) }; })));
  MAPS.map1.gateWall = GATE;
  // Pushes a point with radius r out of any wall it overlaps, to the nearest side.
  // The client predicts with it and the server enforces the same answer.
  function collide(map, x, y, r) {
    if (!map.solids) return { x, y };
    const pad = r == null ? 26 : r;
    for (const s of map.solids) {
      const dx = x - s.x, dy = y - s.y, reach = s.hw + s.hh + pad;
      if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
      const c = Math.cos(s.a), n = Math.sin(s.a), lx = dx * c - dy * n, ly = dx * n + dy * c;
      const ox = s.hw + pad - Math.abs(lx), oy = s.hh + pad - Math.abs(ly);
      if (ox <= 0 || oy <= 0) continue;
      const nx = ox < oy ? (lx < 0 ? -1 : 1) * (s.hw + pad) : lx, ny = ox < oy ? ly : (ly < 0 ? -1 : 1) * (s.hh + pad);
      x = s.x + nx * c + ny * n; y = s.y - nx * n + ny * c;
    }
    return { x, y };
  }
  // where a service is used from: its door, or the middle of the front on compact maps
  const doorOf = b => b.door || { x: b.x, y: b.y + b.h / 2 };
  // ---------- direct kingdom travel + war ground ----------
  const TRAVEL = { map1: [['blue1', '🔵 إلى المملكة الزرقاء', 900], ['yellow1', '🟡 إلى المملكة الصفراء', 1700]],
    blue1: [['map1', '🔴 إلى المملكة الحمراء', 900], ['yellow1', '🟡 إلى المملكة الصفراء', 1700]],
    yellow1: [['map1', '🔴 إلى المملكة الحمراء', 900], ['blue1', '🔵 إلى المملكة الزرقاء', 1700]] };
  for (const [from, list] of Object.entries(TRAVEL))
    MAPS[from].travel = list.map(([to, ar, x]) => ({ x, y: 1175, ar, to, tx: MAPS[to].spawn.x, ty: MAPS[to].spawn.y }))
      .concat([{ x: 1300, y: 900, ar: '⚔️ ساحة حرب الممالك', to: 'war', tx: 1300, ty: 2250 }]);
  [at(-10, 54), at(10, 54), at(-7, -54)].forEach((p, i) => Object.assign(MAPS.map1.travel[i], p));
  MAPS.war = { id: 'war', ar: 'ساحة حرب الممالك', levels: 'حرب', w: 2600, h: 2600, kingdom: 'red', terrain: 'green', warGround: true,
    village: { x: 1300, y: 2350, r: 300 }, safe: { x: 1300, y: 2350, r: 190 }, spawn: { x: 1300, y: 2350 },
    gates: [], buildings: [], waters: [{ type: 'lake', x: 1300, y: 1300, rx: 220, ry: 150 }], bridges: [], docks: [],
    campfires: [{ x: 1450, y: 2350 }], stones: [],
    portal: { x: 1300, y: 2500, ar: 'العودة لمملكتك', to: 'map1', tx: MAPS.map1.spawn.x, ty: MAPS.map1.spawn.y, home: true },
    controlPoints: [ { id: 'cp1', ar: 'نقطة الشمال', x: 1300, y: 450, r: 190 },
      { id: 'cp2', ar: 'نقطة الغرب', x: 450, y: 1300, r: 190 }, { id: 'cp3', ar: 'نقطة الشرق', x: 2150, y: 1300, r: 190 } ],
    spawns: [], stoneWave: ['wolf'], treeSeed: 555, treeCount: 120 };
  return { RARITIES, CLASSES, SKILLS, STATS, statPointsForLevel, statResetCost, TALENTS, talentPointsForLevel, talentResetCost, talentNode, COMBAT, UNARMED, SKILL_FX, MONSTERS, FISH, RECIPES, HORSES, FLYING_MOUNTS, PETS, SHOPS, MAPS, collide, doorOf, UNIT, KINGDOMS, ECONOMY, canonicalItemValue, npcSellValue, upgradeCost, repairCost, travelFee, caveFee, warehouseExpandCost };
});
