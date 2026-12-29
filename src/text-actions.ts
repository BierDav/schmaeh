/** What can be done with a text. Every change says what went live and offers the way back. */
import { untrack } from "solid-js";
import { plain, type Text } from "../shared/texts";
import { auth, keepUnsent, patchText, refreshTexts, refreshWorkspace, unsentTexts, type TextList } from "./data";
import { t } from "./i18n";
import { callAction, pushToast, RequestError } from "./live";
import { problemText } from "./problems";
import { go, route, withQuery } from "./router";
import { projectName } from "./ui";

export const shortly = (text: string) => (text.length > 44 ? `${text.slice(0, 42).trimEnd()}…` : text);
export const me = () => auth()?.user?.name || auth()?.user?.username || null;
/** Known failures are said in the words of the pages; the rest as the server says it. */
export const sayError = (cause: unknown, repo?: string) => {
  const known = cause instanceof RequestError && cause.problem && cause.problem !== "unknown" ? problemText(cause.problem, { repo }) : undefined;
  pushToast(known ? `${known.what} ${known.todo}` : cause instanceof Error ? cause.message : t("unexpectedError"), "error");
};

/** After something is taken back, the text it was about is the one to look at, not the one that came after it. */
export function showAgain(project: string, locale: string, key: string) {
  const [, here, language, view] = route().parts, shown = route().query.get("text");
  if (here === project && language === locale && (view === "round" || (!view && (shown || route().query.get("show") === "look"))) && shown !== key) go(withQuery({ text: key }), { replace: view === "round" });
}

export async function saveText(project: string, list: TextList, text: Text, value: string): Promise<boolean> {
  const locale = list.voice.locale;
  // A line break at the end is a slip of the hand, unless the app's own text has one.
  if (!/\s$/.test(text.source)) value = value.trimEnd();
  try {
    await callAction("drafts.save", { project, catalog: list.catalog, locale, messages: { [text.key]: value }, reviewed: true });
  } catch (cause) {
    // Nothing is lost: the text stays in this browser until it can be saved.
    keepUnsent(project, locale, text.key, value);
    pushToast(t("notSaved", { reason: cause instanceof Error ? cause.message : t("unexpectedError") }), "error");
    return false;
  }
  keepUnsent(project, locale, text.key, undefined);
  const now = new Date().toISOString();
  patchText(project, locale, text.key, { value, live: true, origin: "human", author: me(), updatedAt: now, checkedAt: now, checkedBy: me(), concern: null, rejected: null });
  pushToast(t("textLive", { text: shortly(plain(text.kind, value, 3, locale)), project: projectName(project) }), "success", { label: t("undo"), run: () => void undoText(project, locale, text) });
  return true;
}

export async function undoText(project: string, locale: string, text: Text): Promise<void> {
  try {
    await callAction("texts.undo", { project, locale, key: text.key });
    patchText(project, locale, text.key, text);
    refreshTexts(project, locale);
    showAgain(project, locale, text.key);
    pushToast(text.value === null ? t("missingAgain", { text: shortly(plain(text.kind, text.source)) }) : t("liveAgain", { text: shortly(plain(text.kind, text.value, 3, locale)), project: projectName(project) }), "success");
  } catch (cause) { sayError(cause); }
}

/** Takes back that a text was found right, and goes back to it. */
export async function unread(project: string, locale: string, text: Text): Promise<void> {
  if (!await checkText(project, locale, [text], false)) return;
  showAgain(project, locale, text.key);
  pushToast(t("waitsAgain", { text: shortly(plain(text.kind, text.value ?? "", 3, locale)) }), "success");
}

/** Says that AI's text is right as it is. */
export async function checkText(project: string, locale: string, texts: Text[], checked = true): Promise<boolean> {
  const now = new Date().toISOString();
  for (const text of texts) patchText(project, locale, text.key, checked ? { checkedAt: now, checkedBy: me() } : { checkedAt: null, checkedBy: null });
  try {
    for (let i = 0; i < texts.length; i += 500) await callAction("texts.check", { project, locale, keys: texts.slice(i, i + 500).map(text => text.key), checked });
    refreshWorkspace();
    return true;
  } catch (cause) {
    refreshTexts(project, locale);
    sayError(cause);
    return false;
  }
}

/** Leaving must not look like losing: says where a text is that was half-typed since now. Today shows it itself. */
export function sayWhatIsKept(project: string, locale: string): () => void {
  const since = Date.now();
  return () => untrack(() => {
    if (route().parts.length && unsentTexts().some(item => item.project === project && item.locale === locale && item.at >= since)) pushToast(t("draftKept"));
  });
}
