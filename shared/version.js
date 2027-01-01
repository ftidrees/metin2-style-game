// Game version — bump this when shipping new client/server code.
// The admin "publish update" flow can raise the published version above this
// (stored in db.update) so players get notified without editing code.
(function (root) {
  root.GAME_VERSION = '3.1.0';
  root.GAME_UPDATE_NOTES = 'الإصدار 3.1 Upscale: دقة رسم داخلية أعلى من الشاشة بحد أداء آمن، وضع Ultra جديد للتلفزيون والكمبيوتر القوي، خامات إجرائية أصلية بدقة مضاعفة مع تفاصيل سطح Bump وترشيح Anisotropic حتى 16x، ظلال أحدّ حتى 4096 في Ultra، إضاءة شمس وFill وتوهج Bloom وتدرج ألوان وحدة صورة وفينييت خفيف، سماء بتوهج شمس وسحب ونجوم أكثف، مياه أوضح بلمعة Clearcoat، عشب وزخارف وجبال أكثف ونماذج أنعم. العالية مناسبة كبداية لـROG Ally، والمتوسطة/المنخفضة وتوفير البطارية للجوال وSteam Deck. كل الأنظمة والحفظ والتحكم كما هي.';
})(typeof module !== 'undefined' && module.exports ? module.exports : (typeof window !== 'undefined' ? window : globalThis));
