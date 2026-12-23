/** Guesses where a text sits in the app, from the texts around it. A sketch, never the truth. */
import { keyWords, partsOf, placeOf, roleOf, type Role, type Text } from "../shared/texts";

export type SceneKind = "dialog" | "form" | "nav" | "push" | "mail" | "list" | "alone";
export type SceneItem = { text: Text; role: Role };
export type Scene = { kind: SceneKind; items: SceneItem[] };

const order: Role[] = ["subject", "title", "label", "placeholder", "body", "item", "hint", "error", "nav", "action", "secondary"];
/** Keeps [current] in view when there are more neighbours than fit. */
function around(items: SceneItem[], current: Text, most = 6): SceneItem[] {
  if (items.length <= most) return items;
  const at = items.findIndex(item => item.text.key === current.key);
  const start = Math.min(Math.max(0, at - 2), items.length - most);
  return items.slice(start, start + most);
}

export function sceneFor(texts: readonly Text[], current: Text): Scene {
  const place = placeOf(current.key);
  const withRole = (text: Text): SceneItem => ({ text, role: roleOf(text.key, text.source) });
  const sorted = (items: Text[]) => items.map(withRole).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  const words = keyWords(current.key);
  const same = texts.filter(text => placeOf(text.key) === place);

  if (words.some(word => /^(push|notification|notifications)$/.test(word)) && same.length) return { kind: "push", items: around(sorted(same), current, 3) };
  if (same.some(text => roleOf(text.key, text.source) === "subject")) return { kind: "mail", items: around(sorted(same), current, 4) };
  const role = roleOf(current.key, current.source);
  if (role === "nav") return { kind: "nav", items: around(same.map(withRole), current) };

  const items = sorted(same);
  const has = (...roles: Role[]) => items.some(item => roles.includes(item.role));
  if (items.length >= 2 && items.length <= 8 && has("title") && has("body", "action", "secondary", "hint")) return { kind: "dialog", items: around(items, current) };
  if (has("label", "placeholder") && items.length >= 2) return { kind: "form", items: around(items, current) };
  if (items.length >= 2) return { kind: "list", items: around(same.map(withRole), current) };

  // Alone in its place: whatever else is in the same part of the app is better than nothing.
  const parts = partsOf(texts.map(text => text.key));
  const part = parts.get(current.key);
  const siblings = part ? texts.filter(text => parts.get(text.key) === part) : [];
  if (siblings.length >= 3) return { kind: "list", items: around(siblings.map(withRole), current) };
  return { kind: "alone", items: [withRole(current)] };
}
