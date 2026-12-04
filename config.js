/* المحبرة — إعدادات النظام الموحدة */
window.MihbaraConfig = Object.freeze({
  API_URL: 'https://script.google.com/macros/s/AKfycbxao2vzL5tPFhirn-Bb98Dx9XobBJEH0M89Dzsma2aqvshgzSL4dx6ebPhSgR8WO-WoRQ/exec',
  CLASSES: Object.freeze({
    all: 'عام',
    '5A': 'خامس ١',
    '5B': 'خامس ٢',
    '5C': 'خامس ٣'
  }),
  CLASS_KEYS: Object.freeze(['5A', '5B', '5C']),
  safeImageUrl(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(raw)) return raw;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:') return parsed.href;
    } catch {}
    return '';
  }
});
