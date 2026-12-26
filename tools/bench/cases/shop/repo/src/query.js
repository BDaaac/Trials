/** Разбирает строку вида "a=1&b=2". Повтор ключа перезаписывает прежнее значение, пустые пары пропускаются. */
export function parseQuery(text) {
  const out = Object.create(null);
  for (const pair of text.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq < 0 ? pair : pair.slice(0, eq);
    const value = eq < 0 ? '' : pair.slice(eq + 1);
    out[decodeURIComponent(key)] = decodeURIComponent(value);
  }
  return out;
}
