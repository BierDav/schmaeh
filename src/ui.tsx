/** Small shared pieces. A blue sign is a place, serif is what an app says, red is what needs a person. */
import type { JSX } from "@solidjs/web";
import { createMemo, For, onSettled, Show } from "solid-js";
import { readable, type Text } from "../shared/texts";
import { spoken, region, t, type Key } from "./i18n";
import { projectUrl } from "./router";

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const mod = isMac ? "⌘" : "Ctrl";
export const alt = isMac ? "⌥" : "Alt";

const icons = {
  search: "M7 12.5a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11ZM11 11l3.5 3.5",
  close: "M3.5 3.5l9 9M12.5 3.5l-9 9",
  check: "M3 8.5l3.2 3.2L13 4.8",
  chevron: "M6 3.5L10.5 8 6 12.5",
  back: "M10 3.5L5.5 8l4.5 4.5",
  up: "M13.5 8h-11M7 3.5L2.5 8 7 12.5",
  down: "M3.5 6L8 10.5 12.5 6",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  plus: "M8 3v10M3 8h10",
  menu: "M2.5 4.5h11M2.5 8h11M2.5 11.5h7",
  undo: "M5.5 3L2.5 6l3 3M2.5 6h6.75a4 4 0 1 1 0 8H6",
  edit: "M3 13l.7-2.9L10.8 3l2.2 2.2-7.1 7.1L3 13Z",
  settings: "M2.5 5h5M11.5 5h2M2.5 11h2M8.5 11h5M9.5 3v4M6.5 9v4",
  today: "M2.5 3.5h11v9h-11zM2.5 6.5h11M5.5 9.5h5",
} as const;

export function Icon(props: { name: keyof typeof icons; size?: number }) {
  return (
    <svg class="icon" viewBox="0 0 16 16" width={props.size ?? 16} height={props.size ?? 16} aria-hidden="true">
      <path d={icons[props.name]} fill="none" stroke="currentColor" stroke-width={props.name === "more" ? 2.4 : 1.6} stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

/** Project names are slugs; people read them as names. */
export const projectName = (project: string) => project.split("-").map(word => word.slice(0, 1).toUpperCase() + word.slice(1)).join(" ");

/** The enamel sign that says which app something belongs to. */
export function Sign(props: { project: string; link?: boolean; large?: boolean }) {
  return (
    <Show when={props.link} fallback={<span class={["sign", { large: Boolean(props.large) }]}>{projectName(props.project)}</span>}>
      <a class={["sign", { large: Boolean(props.large) }]} href={projectUrl(props.project)}>{projectName(props.project)}</a>
    </Show>
  );
}

/** The way up from a page, before its title. It says where it leads, because that is not always where somebody came from. */
export function BackTo(props: { project?: string }) {
  return (
    <a class="button back-to" href={props.project ? projectUrl(props.project) : "/"} aria-label={props.project ? t("backToProject", { project: projectName(props.project) }) : t("toToday")}>
      <Icon name="up" />{props.project ? projectName(props.project) : t("today")}
    </a>
  );
}

/** A text as people read it, with believable values where the app fills some in. */
/** Quotation marks belong to the sentence around a text, so they follow the interface. */
const quotes = () => (spoken().startsWith("de") ? ["„", "“"] : ["“", "”"]);

export function Said(props: { kind: Text["kind"]; value: string; lang?: string; count?: number; quote?: boolean }) {
  const pieces = createMemo(() => readable(props.kind, props.value, props.count));
  return (
    <span class="said" lang={props.lang}>
      {props.quote ? quotes()[0] : ""}
      <For each={pieces()}>{piece => (piece.name ? <span class="value">{piece.text}</span> : <>{piece.text}</>)}</For>
      {props.quote ? quotes()[1] : ""}
    </span>
  );
}

/** The keys for something. [typing] are the ones that work while a field has the cursor, where a letter would only type itself. */
export function Kbd(props: { keys: string; typing?: string }) {
  const caps = (keys: string, kind: string) => <span class={["keys", kind]} aria-hidden="true"><For each={keys.split(" ")}>{key => <kbd>{key}</kbd>}</For></span>;
  return (
    <Show when={props.keys}>
      {caps(props.keys, props.keys.includes(" ") ? "" : props.typing ? "outside" : "single")}
      <Show when={props.typing}>{keys => caps(keys(), "inside")}</Show>
    </Show>
  );
}

/** A choice in the middle of a sentence. */
export function Choice(props: { label: string; value: string; options: [value: string, text: string][]; disabled?: boolean; onChoose: (value: string) => void }) {
  return (
    <select class="choice" aria-label={props.label} value={props.value} disabled={props.disabled} onChange={event => props.onChoose(event.currentTarget.value)}>
      <For each={props.options}>{([value, text]) => <option value={value} selected={value === props.value}>{text}</option>}</For>
    </select>
  );
}

export function Progress(props: { done: number; total: number; label: string }) {
  const share = () => (props.total ? Math.min(100, Math.round((props.done / props.total) * 100)) : 0);
  return (
    <span class="progress" role="progressbar" aria-label={props.label} aria-valuenow={share()} aria-valuemin="0" aria-valuemax="100">
      <span style={{ width: `${Math.max(share(), 2)}%` }} />
    </span>
  );
}

/** Loading, failed or empty: what it means and what to do. */
export function Notice(props: { title: string; children?: JSX.Element; action?: JSX.Element; tone?: "error" }) {
  return (
    <div class="notice" data-tone={props.tone} role={props.tone === "error" ? "alert" : undefined}>
      <h2>{props.title}</h2>
      <Show when={props.children}><p>{props.children}</p></Show>
      <Show when={props.action}><div class="actions">{props.action}</div></Show>
    </div>
  );
}

export function Waiting(props: { lines?: number }) {
  return (
    <div class="waiting" role="status" aria-label={t("loading")}>
      <For each={Array.from({ length: props.lines ?? 5 }, (_, i) => i)}>{i => <span style={{ width: `${[62, 88, 74, 45, 80][i % 5]}%` }} />}</For>
    </div>
  );
}

export function Failed(props: { what: string; retry: () => void }) {
  return (
    <Notice tone="error" title={t("loadFailed")} action={<button type="button" onClick={() => props.retry()}>{t("tryAgain")}</button>}>
      {props.what}
    </Notice>
  );
}

/** A menu that closes on Escape, on a click elsewhere and after a choice. */
export function Menu(props: { label: string; button: JSX.Element; class?: string; children: JSX.Element }) {
  let box!: HTMLDetailsElement;
  const close = (event: Event) => { if (box.open && !box.contains(event.target as Node)) box.open = false; };
  // Listens before everything else, wherever the focus is: Escape closes the menu and does nothing more.
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !box.open) return;
    event.stopPropagation();
    box.open = false;
    box.querySelector("summary")?.focus();
  };
  onSettled(() => {
    document.addEventListener("click", close);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", escape, true); };
  });
  return (
    <details class={["menu", props.class]} ref={el => { box = el; }}>
      <summary aria-label={props.label}>{props.button}</summary>
      <div class="menu-body" onClick={event => { if ((event.target as Element).closest("a, button:not([data-stay])")) box.open = false; }}>{props.children}</div>
    </details>
  );
}

/** Asks before something that people outside would notice. Without [confirm] it only tells something. */
export function Dialog(props: { open: boolean; title: string; confirm?: string; danger?: boolean; busy?: boolean; onConfirm?: () => void; onClose: () => void; children: JSX.Element }) {
  return (
    <Show when={props.open}>
      <dialog
        class="dialog" aria-label={props.title}
        ref={el => queueMicrotask(() => { if (el.isConnected && !el.open) el.showModal(); })}
        onCancel={event => { event.preventDefault(); props.onClose(); }}
        onClick={event => { if (event.target === event.currentTarget) props.onClose(); }}
      >
        <form method="dialog" onSubmit={event => { event.preventDefault(); if (props.confirm) props.onConfirm?.(); else props.onClose(); }}>
          <h2>{props.title}</h2>
          <div class="dialog-text">{props.children}</div>
          <div class="actions">
            <Show when={props.confirm} fallback={<button type="submit">{t("close")}</button>}>
              <button type="submit" class={props.danger ? "danger" : "primary"} disabled={props.busy}>{props.confirm}</button>
              <button type="button" onClick={() => props.onClose()}>{t("cancel")}</button>
            </Show>
          </div>
        </form>
      </dialog>
    </Show>
  );
}

const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** "today at 9:12", "yesterday at 4:20", "on 3 December". */
export function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  const days = Math.round((day(new Date()) - day(date)) / 86_400_000);
  const time = date.toLocaleTimeString(region(), { hour: "2-digit", minute: "2-digit" });
  if (Date.now() - date.getTime() < 90_000) return t("whenNow");
  if (days === 0) return t("whenToday", { time });
  if (days === 1) return t("whenYesterday", { time });
  return t("whenDay", { day: date.toLocaleDateString(region(), { day: "numeric", month: "long" }) });
}

/** A key pair `…One` and `…Other`, chosen by [count]. */
export function tn(key: string, count: number, args: Record<string, string | number> = {}): string {
  return t(`${key}${count === 1 ? "One" : "Other"}` as Key, { count: count.toLocaleString(spoken()), ...args });
}
