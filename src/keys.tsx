/** Every key in one place, opened with "?" from anywhere. */
import { createSignal, For, onSettled } from "solid-js";
import { t, type Key } from "./i18n";
import { alt, Dialog, Kbd, mod } from "./ui";

const [open, setOpen] = createSignal(false, { ownedWrite: true });
export const showKeys = () => setOpen(true);

const groups: [Key, [string[], Key][]][] = [
  ["keysText", [[["↵"], "soundsRight"], [["E"], "changeIt"], [["W", `${alt} W`], "showOther"], [["1–4", `${alt} 1–4`], "keyTake"], [[`${mod} ↵`], "keySaveNext"], [[`${mod} S`], "keySaveStay"], [["Esc"], "keyLeave"]]],
  ["keysRound", [[["S", "→", `${alt} ↓`], "skip"], [["←", `${alt} ↑`], "previousText"], [["Esc"], "endRound"]]],
  ["keysList", [[["↓", "J"], "keyNext"], [["↑", "K"], "keyBefore"]]],
  ["keysEverywhere", [[[`${mod} Z`], "undo"], [[`${mod} K`, "/"], "findPlaceholder"], [["?"], "keysTitle"]]],
];

export function KeyOverview() {
  onSettled(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "?" || event.metaKey || event.ctrlKey || document.querySelector("dialog[open]")) return;
      if ((event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      showKeys();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
  return (
    <Dialog open={open()} title={t("keysTitle")} onClose={() => setOpen(false)}>
      <div class="key-groups">
        <For each={groups}>{([title, keys]) => (
          <section>
            <h3>{t(title)}</h3>
            <dl><For each={keys}>{([names, does]) => <div><dt><For each={names}>{name => <Kbd keys={name} />}</For></dt><dd>{t(does)}</dd></div>}</For></dl>
          </section>
        )}</For>
      </div>
    </Dialog>
  );
}
