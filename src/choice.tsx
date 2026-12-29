/** The same searchable list for a choice in a sentence, a form field or an editable model name. */
import { createEffect, createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { t } from "./i18n";
import { Icon } from "./ui";

type Option = [value: string, text: string, group?: string];
const writes = { ownedWrite: true };
const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

export function Choice(props: {
  label: string; value: string; options: Option[]; disabled?: boolean;
  /** A suggestion list also accepts arbitrary text. */
  editable?: boolean; placeholder?: string;
  onChoose: (value: string) => void;
}) {
  const id = createUniqueId();
  let control!: HTMLElement, menu!: HTMLSpanElement, search: HTMLInputElement | undefined;
  const [open, setOpen] = createSignal(false, writes);
  const [at, setAt] = createSignal(-1, writes);
  const [query, setQuery] = createSignal("", writes);
  const options = createMemo(() => {
    const words = fold(query().trim()).split(/\s+/);
    return !query() ? props.options : props.options.filter(([value, text]) => {
      const row = fold(`${text} ${value}`);
      return words.every(word => row.includes(word));
    });
  });
  const groups = createMemo(() => {
    const groups: { name?: string; start: number; items: Option[] }[] = [];
    options().forEach((item, index) => {
      const name = query() ? undefined : item[2];
      if (!groups.length || groups.at(-1)?.name !== name) groups.push({ name, start: index, items: [] });
      groups.at(-1)!.items.push(item);
    });
    return groups;
  });
  const selected = (list = props.options) => list.findIndex(([value]) => value === props.value);
  const expanded = () => open() && !props.disabled && (props.editable ? options().length : props.options.length) > 0;
  const activeId = () => expanded() && options()[at()] ? `${id}-${at()}` : undefined;

  function close(focus = false) {
    setOpen(false);
    setQuery("");
    if (focus) control.focus({ preventScroll: true });
  }
  function show(index: number, text = "") {
    setAt(index);
    setQuery(text);
    setOpen(true);
  }
  function choose(index: number) {
    const option = options()[index];
    if (!option || props.disabled) return;
    close(true);
    if (props.value !== option[0]) props.onChoose(option[0]);
  }
  function keys(event: KeyboardEvent) {
    if (event.isComposing || event.ctrlKey || event.metaKey) return;
    const key = event.key, count = options().length;
    if (key === "Tab") return close(expanded());
    if (key === "Escape" && expanded()) {
      if (!props.editable && query()) show(Math.max(0, selected()));
      else close(true);
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      const by = key === "ArrowDown" ? 1 : -1;
      if (!expanded()) show(selected() < 0 ? (by > 0 ? 0 : count - 1) : selected(), query());
      else if (count) setAt(at() < 0 && by < 0 ? count - 1 : (at() + by + count) % count);
    } else if (key === "Enter" || (!props.editable && event.target === control && key === " ")) {
      if (expanded() && at() >= 0) choose(at());
      else if (props.editable) return close();
      else show(Math.max(0, selected()));
    } else if (!props.editable && !query() && (key === "Home" || key === "End")) show(key === "Home" ? 0 : count - 1);
    else if (!props.editable && event.target === control && key.length === 1 && !event.altKey) show(0, key);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  // Listen before the editor and global keyboard shortcuts.
  onSettled(() => {
    control.addEventListener("keydown", keys);
    menu.addEventListener("keydown", keys);
    return () => { control.removeEventListener("keydown", keys); menu.removeEventListener("keydown", keys); };
  });

  // Dismiss even an empty list, so late suggestions stay closed after focus moves.
  createEffect(open, opened => {
    if (!opened) return;
    const outside = (event: Event) => {
      const node = event.target as Node;
      if (!control.contains(node) && !menu.contains(node)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  });

  // The top layer escapes scrolling panes and stays inside a modal dialog's focus scope.
  createEffect(expanded, visible => {
    if (!visible) return;
    menu.showPopover();
    const place = (event?: Event) => {
      if (event?.target instanceof Node && menu.contains(event.target)) return;
      const rect = control.getBoundingClientRect(), gap = 6, edge = 10;
      if (rect.bottom < 0 || rect.top > innerHeight || !rect.width) return close();
      // The software keyboard can shrink the visible part of the window without a window resize.
      const viewport = window.visualViewport;
      const top = (viewport?.offsetTop ?? 0) + edge, bottom = top + (viewport?.height ?? innerHeight) - 2 * edge;
      const below = bottom - rect.bottom - gap, above = rect.top - top - gap;
      menu.style.minWidth = `${Math.min(Math.max(240, rect.width), innerWidth - 2 * edge)}px`;
      const up = below < Math.min(menu.scrollHeight, 350) && above > below;
      const room = Math.max(above, below);
      const height = Math.min(350, room < 160 ? bottom - top : room);
      menu.style.maxHeight = `${Math.max(0, height)}px`;
      const y = up ? rect.top - menu.offsetHeight - gap : rect.bottom + gap;
      menu.style.top = `${Math.max(top, Math.min(y, bottom - menu.offsetHeight))}px`;
      menu.style.left = `${Math.max(edge, Math.min(rect.left, innerWidth - menu.offsetWidth - edge))}px`;
    };
    place();
    if (search && document.activeElement !== search) search.focus({ preventScroll: true });
    const observer = new ResizeObserver(() => place());
    observer.observe(menu);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    document.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      if (menu.matches(":popover-open")) menu.hidePopover();
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      document.removeEventListener("scroll", place, true);
    };
  });
  createEffect(() => [activeId(), options()] as const, ([active]) => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: "nearest" });
  });

  return (
    <>
      <Show when={props.editable} fallback={
        <button type="button" class="choice" data-stay="" ref={el => { control = el; }}
          role="combobox" aria-label={props.label} aria-controls={id} aria-expanded={expanded() ? "true" : "false"}
          disabled={props.disabled || !props.options.length} onClick={() => expanded() ? close(true) : show(Math.max(0, selected()))}>
          <span>{props.options[selected()]?.[1] ?? props.value}</span><Icon name="down" size={14} />
        </button>
      }>
        <input ref={el => { control = el; }} value={props.value} placeholder={props.placeholder} disabled={props.disabled}
          role="combobox" aria-label={props.label} aria-controls={id} aria-expanded={expanded() ? "true" : "false"} aria-activedescendant={activeId()}
          aria-autocomplete="list" autocomplete="off" spellcheck={false} onClick={() => show(selected(options()), query())}
          onInput={event => {
            const value = event.currentTarget.value;
            props.onChoose(value);
            show(-1, value);
          }} />
      </Show>
      <span class="choice-list" popover="manual" ref={el => { menu = el; }}>
        <Show when={!props.editable && expanded()}>
          <span class="choice-search">
            <input ref={el => { search = el; }} type="search" autofocus role="combobox" aria-expanded="true" aria-autocomplete="list" aria-label={t("search")} placeholder={t("search")}
              aria-controls={id} aria-activedescendant={activeId()} autocomplete="off" spellcheck={false}
              value={query()} onInput={event => show(0, event.currentTarget.value)} />
          </span>
        </Show>
        <span class="choice-options" id={id} role="listbox" aria-label={props.label} onMouseDown={event => event.preventDefault()} onClick={event => event.preventDefault()}>
          <For each={expanded() ? groups() : []}>{group => (
            <span role={group.name ? "group" : undefined} aria-label={group.name}>
              <Show when={group.name}><span class="choice-group" aria-hidden="true">{group.name}</span></Show>
              <For each={group.items}>{([value, text], i) => {
                const index = () => group.start + i();
                return (
                  <span role="option" id={`${id}-${index()}`} aria-selected={value === props.value ? "true" : "false"} data-active={at() === index() ? "" : undefined}
                    onPointerMove={event => { if (event.pointerType === "mouse") setAt(index()); }} onClick={() => choose(index())}>
                    <span>{text}</span><Show when={value === props.value}><Icon name="check" /></Show>
                  </span>
                );
              }}</For>
            </span>
          )}</For>
        </span>
        <Show when={expanded() && !options().length}><span class="choice-empty" role="status">{t("nothingFound", { query: query() })}</span></Show>
      </span>
    </>
  );
}
