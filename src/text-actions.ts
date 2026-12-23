/** What can be done with a text. Every change says what went live and offers the way back. */
import { plain, type Text } from "../shared/texts";
import { auth, keepUnsent, patchText, refreshTexts, refreshWorkspace, type TextList } from "./data";
import { t } from "./i18n";
import { callAction, pushToast } from "./live";
import { projectName } from "./ui";

export const shortly = (text: string) => (text.length > 44 ? `${text.slice(0, 42).trimEnd()}…` : text);
export const me = () => auth()?.user?.name || auth()?.user?.username || null;
export const sayError = (cause: unknown) => pushToast(cause instanceof Error ? cause.message : t("unexpectedError"), "error");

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
  pushToast(t("textLive", { text: shortly(plain(text.kind, value)), project: projectName(project) }), "success", { label: t("undo"), run: () => void undoText(project, locale, text) });
  return true;
}

export async function undoText(project: string, locale: string, text: Text): Promise<void> {
  try {
    await callAction("texts.undo", { project, locale, key: text.key });
    patchText(project, locale, text.key, text);
    refreshTexts(project, locale);
    pushToast(text.value === null ? t("undoneMissing") : t("undone", { project: projectName(project) }), "success");
  } catch (cause) { sayError(cause); }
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
