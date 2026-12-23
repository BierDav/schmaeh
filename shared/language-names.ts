/**
 * Build the index once with Bun's full ICU. Some browsers omit names like Klingon
 * and Swiss German, and checking all the three-letter codes blocks the first keystroke.
 */
export function languageNames() {
  const english = new Intl.DisplayNames("en", { type: "language", fallback: "none" });
  const german = new Intl.DisplayNames("de", { type: "language", fallback: "none" });
  const names: Record<string, string[]> = {};
  function add(tag: string) {
    const name = english.of(tag);
    if (!name || Intl.getCanonicalLocales(tag)[0] !== tag) return;
    const native = new Intl.DisplayNames(tag, { type: "language", fallback: "none" }).of(tag);
    const labels = [name, german.of(tag) ?? name];
    if (native && !labels.includes(native)) labels.push(native);
    names[tag] = labels;
  }
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (const a of letters) for (const b of letters) add(a + b);
  for (const a of letters) for (const b of letters) for (const c of letters) add(a + b + c);
  for (const tag of ["de-AT", "de-CH", "en-GB", "en-US", "en-CA", "en-AU", "pt-BR", "pt-PT", "es-419", "es-MX", "fr-CA", "fr-CH", "zh-Hans", "zh-Hant"]) add(tag);
  return names;
}
