// Game version — bump this when shipping new client/server code.
// The admin "publish update" flow can raise the published version above this
// (stored in db.update) so players get notified without editing code.
(function (root) {
  root.GAME_VERSION = '3.0.0';
  root.GAME_UPDATE_NOTES = 'الإصدار 3.0: اللعبة صارت ثلاثية الأبعاد حقيقية — كاميرا ثالث شخص دوّارة مع زوم (اسحب بالفأرة أو الإصبع، عصا اليد اليمنى للكاميرا)، قرية المملكة الحمراء بمبانٍ ثلاثية وأسقف مائلة ونوافذ مضيئة وفوانيس وأعلام ونافورة ودائرة أمان ذهبية، أرضية ومياه وسماء وإضاءة وظلال وليل ونهار وطقس، شخصيات ووحوش ثلاثية بحركات مشي وهجوم وملاكمة، أحجار متوهجة وتأثيرات مهارات، وملصقات أسماء وأرقام ضرر واضحة للتلفزيون. كل الخرائط العشر بنفس الأسلوب الثلاثي، وكل الأنظمة كما هي: حسابات وقتال واقتصاد ومواهب وخصائص وشات وأصدقاء وصوت قربي وتحديثات وأداة مدير. إعدادات جودة للتلفزيون وROG Ally وSteam Deck والجوال، وخيار إيقاف الثلاثي من القائمة الرئيسية للرجوع للثنائي.';
})(typeof module !== 'undefined' && module.exports ? module.exports : (typeof window !== 'undefined' ? window : globalThis));
