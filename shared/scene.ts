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

/** Keep related fields together, including flat keys such as signInEmailLabel and signInEmailPlaceholder. */
function place(key: string) {
  const name = placeOf(key);
  // A shared prefix on one-word keys is not evidence that they appear together.
  return name || key;
}

export function groupScenes<T extends SceneText>(texts: readonly T[]) {
  const groups = new Map<string, SceneItem<T>[]>();
  for (const text of texts) {
    const name = place(text.key);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push({ text, role: roleOf(text.key, text.source) });
  }
  return (current: T): Scene<T> => {
    const items = groups.get(place(current.key)) ?? [{ text: current, role: roleOf(current.key, current.source) }];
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

/** Spend a trial's existing text budget on whole screens. Give a requested text the first place. */
export function trialScenes(texts: SceneText[], ranked: string[], limit: number, focus?: string) {
  const at = groupScenes(texts);
  const byKey = new Map(texts.map(text => [text.key, text]));
  const candidates = [...new Set(focus ? [focus, ...ranked] : ranked)].map(key => {
    const scene = at(byKey.get(key)!);
    return { ...scene, focus: key };
  });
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
