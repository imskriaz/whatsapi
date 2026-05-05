function textValue(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = textValue(item);
      if (text) return text;
    }
    return '';
  }
  if (typeof value === 'object') {
    for (const key of ['text', 'name', 'description', 'subject', 'title', 'handle', 'value', 'code', 'directPath', 'direct_path']) {
      const text = textValue(value[key]);
      if (text) return text;
    }
    return '';
  }
  return String(value).trim();
}

function normalizeWhatsappDirectPath(value) {
  const text = textValue(value);
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text;
  if (text.startsWith('//')) return `https:${text}`;
  if (text.startsWith('/')) return `https://mmg.whatsapp.net${text}`;
  return text;
}

module.exports = {
  textValue,
  normalizeWhatsappDirectPath,
};
