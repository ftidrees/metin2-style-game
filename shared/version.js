// Game version — bump this when shipping new client/server code.
// The admin "publish update" flow can raise the published version above this
// (stored in db.update) so players get notified without editing code.
(function (root) {
  root.GAME_VERSION = '3.1.0';
  root.GAME_UPDATE_NOTES = 'الإصدار 3.1: قرية المملكة الحمراء الجديدة بالحجم الحقيقي — الخريطة كبرت من 41 مترًا إلى 250 مترًا، ومبانٍ من طابق وطابقين أعلى من الشخصية بعدة مرات، بوابات وأسوار وبرج ونهر وجسور وبحيرات وغابة وتلال، والوحوش صارت قطعانًا متفرقة بالحقول. الجدران صارت توقفك، والكاميرا أقرب وأوطى وما تدخل بالجدران. سرعة الحركة والمهارات ومداها مثل ما هي بدون أي تغيير. شخصيات المملكة الحمراء تبدأ من ساحة القرية الجديدة بعد التحديث.';
})(typeof module !== 'undefined' && module.exports ? module.exports : (typeof window !== 'undefined' ? window : globalThis));
