/** A sketch of one part of an app, inferred from the catalog. Used by the editor and voice trials alike. */
import { keyWords, partsOf, placeOf, roleOf, type Role, type Text } from "./texts";

export type SceneText = Pick<Text, "key" | "source" | "kind">;
export type SceneKind = "dialog" | "form" | "nav" | "push" | "mail" | "list" | "alone";
export type SceneItem<T extends SceneText> = { text: T; role: Role };
export type Scene<T extends SceneText> = { kind: SceneKind; items: SceneItem<T>[] };

/** As many texts as fit, with [key] among them. */
function around<T extends SceneText>(items: SceneItem<T>[], key: string, limit: number) {
  if (items.length <= limit) return items;
  const start = Math.min(Math.max(0, items.findIndex(item => item.text.key === key) - 2), items.length - limit);
  return items.slice(start, start + limit);
}

const order: Role[] = ["subject", "title", "label", "placeholder", "body", "item", "hint", "error", "nav", "action", "secondary"];

export function groupScenes<T extends SceneText>(texts: readonly T[]) {
  const groups = new Map<string, SceneItem<T>[]>();
  for (const text of texts) {
    const name = placeOf(text.key);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push({ text, role: roleOf(text.key, text.source) });
  }
  return (current: T): Scene<T> => {
    const items = groups.get(placeOf(current.key)) ?? [{ text: current, role: roleOf(current.key, current.source) }];
    const words = keyWords(current.key);
    const has = (...roles: Role[]) => items.some(item => roles.includes(item.role));
    const labels = items.filter(item => item.role === "label").length;
    const kind = words.some(word => /^(push|notification|notifications)$/.test(word)) ? "push"
      : has("subject") ? "mail"
      : items.every(item => item.role === "nav") ? "nav"
      : items.length === 1 ? "alone"
      // One label alone may as well be a heading or a name.
      : has("placeholder") || labels > 1 || (labels && has("action")) ? "form"
      : items.length <= 8 && has("title") && has("body", "action", "secondary", "hint") ? "dialog"
      : "list";
    const sorted = kind === "nav" || kind === "list" ? items : [...items].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
    return { kind, items: around(sorted, current.key, kind === "push" ? 3 : kind === "mail" ? 4 : 6) };
  };
}

export function sceneFor<T extends SceneText>(texts: readonly T[], current: T): Scene<T> {
  const scene = groupScenes(texts)(current);
  if (scene.kind !== "alone") return scene;
  // Whatever else is in the same part of the app is better than nothing.
  const parts = partsOf(texts.map(text => text.key)), part = parts.get(current.key);
  const siblings = part ? texts.filter(text => parts.get(text.key) === part) : [];
  if (siblings.length < 3) return scene;
  return { kind: "list", items: around(siblings.map(text => ({ text, role: roleOf(text.key, text.source) })), current.key, 6) };
}

/** Spends a trial's budget of texts on whole screens. A requested text gets the first place. */
function trialScenes<T extends SceneText>(at: (current: T) => Scene<T>, ranked: readonly T[], limit: number, focus?: T) {
  const candidates = [...new Set(focus ? [focus, ...ranked] : ranked)].map(text => ({ ...at(text), focus: text.key }));
  const result: typeof candidates = [], keys = new Set<string>();
  const add = (scene: typeof candidates[number]) => {
    if (keys.size + scene.items.length > limit || scene.items.some(item => keys.has(item.text.key))) return;
    result.push(scene);
    for (const item of scene.items) keys.add(item.text.key);
  };
  if (focus) add(candidates[0]!);
  // Start with a useful interaction, then vary the kinds of screen.
  const first = candidates.find(scene => scene.kind === "dialog" || scene.kind === "form");
  if (first) add(first);
  for (const scene of candidates) if (!result.some(other => other.kind === scene.kind)) add(scene);
  for (const scene of candidates) add(scene);
  return result;
}

/**
 * The trial after [skip] others. Each is drawn from the texts those left out; once all had their turn, it begins again.
 * [lead] gives the first place to the text that ranks first, [focus] to one somebody asks for.
 */
export function trialAfter<T extends SceneText>(texts: readonly T[], keys: readonly string[], rank: (left: string[]) => string[], options: { limit: number; skip: number; lead?: boolean; focus?: string }) {
  const at = groupScenes(texts), byKey = new Map(texts.map(text => [text.key, text]));
  const draw = (left: string[], focus?: string) => {
    const ranked = rank(left).map(key => byKey.get(key)!);
    return trialScenes(at, ranked, options.limit, focus ? byKey.get(focus) : options.lead ? ranked[0] : undefined);
  };
  const trials: { left: string[]; screens: ReturnType<typeof draw> }[] = [];
  for (let left = [...keys]; left.length && trials.length <= options.skip;) {
    const screens = draw(left), shown = new Set(screens.flatMap(screen => screen.items.map(item => item.text.key)));
    trials.push({ left, screens });
    left = left.filter(key => !shown.has(key));
  }
  const trial = trials[options.skip % trials.length];
  return options.focus ? draw(trial?.left ?? [], options.focus) : trial?.screens ?? [];
}
