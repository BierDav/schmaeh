/** A combobox within a sentence or a form. Focus stays on the control while the list is open. */
import { createEffect, createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { Icon } from "./ui";

type Option = [value: string, text: string, group?: string];
const writes = { ownedWrite: true };

export function Choice(props: {
  label: string; value: string; options: Option[]; disabled?: boolean;
  /** A suggestion list also accepts arbitrary text. */
  editable?: boolean; placeholder?: string;
  onChoose: (value: string) => void;
}) {
  const id = createUniqueId();
  let control!: HTMLElement, list!: HTMLSpanElement;
  const [open, setOpen] = createSignal(false, writes);
  const [at, setAt] = createSignal(-1, writes);
  const [filter, setFilter] = createSignal("", writes);
  const options = createMemo(() => filter() ? props.options.filter(([, text]) => text.toLowerCase().includes(filter())) : props.options);
  const selected = () => props.options.findIndex(([value]) => value === props.value);
  const expanded = () => open() && !props.disabled && options().length > 0;
  const activeId = () => expanded() && options()[at()] ? `${id}-${at()}` : undefined;
  let prefix = "", last = 0;

  function close() {
    setOpen(false);
    setFilter("");
    prefix = "";
  }
  function show(index = selected()) {
    setAt(index);
    setOpen(true);
  }
  function choose(index: number) {
    const option = options()[index];
    if (!option || props.disabled) return;
    close();
    control.focus({ preventScroll: true });
    if (props.value !== option[0]) props.onChoose(option[0]);
  }
  function keys(event: KeyboardEvent) {
    if (event.isComposing || event.ctrlKey || event.metaKey) return;
    const key = event.key, count = options().length;
    if (key === "Tab") return close();
    if (key === "Escape" && open()) close();
    else if (!count) return;
    else if (key === "ArrowDown" || key === "ArrowUp") {
      const by = key === "ArrowDown" ? 1 : -1;
      const next = expanded() ? at() + by : selected();
      show(next < 0 && by < 0 ? count - 1 : Math.max(0, next) % count);
    } else if (key === "Enter" || (!props.editable && key === " ")) {
      if (expanded() && at() >= 0) choose(at());
      else if (props.editable) return close();
      else show(Math.max(0, selected()));
    } else if (!props.editable && (key === "Home" || key === "End")) show(key === "Home" ? 0 : count - 1);
    else if (!props.editable && key.length === 1 && !event.altKey) {
      prefix = (event.timeStamp - last < 650 ? prefix : "") + key.toLowerCase();
      last = event.timeStamp;
      const match = options().findIndex(([, text]) => text.toLowerCase().startsWith(prefix));
      if (match >= 0) show(match);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  // Listen at the control, before the editor and global keyboard shortcuts.
  onSettled(() => {
    control.addEventListener("keydown", keys);
    return () => control.removeEventListener("keydown", keys);
  });

  // The top layer escapes scrolling panes and stays inside a modal dialog's focus scope.
  createEffect(() => expanded() && options(), items => {
    if (!items) return;
    list.showPopover();
    const place = (event?: Event) => {
      if (event?.target === list) return;
      const rect = control.getBoundingClientRect(), gap = 6, edge = 10;
      if (rect.bottom < 0 || rect.top > innerHeight || !rect.width) return close();
      const below = innerHeight - rect.bottom - edge - gap, above = rect.top - edge - gap;
      list.style.minWidth = `${Math.min(rect.width, innerWidth - 2 * edge)}px`;
      const up = below < Math.min(list.scrollHeight, 320) && above > below;
      list.style.maxHeight = `${Math.min(320, Math.max(0, up ? above : below))}px`;
      list.style.top = `${up ? rect.top - list.offsetHeight - gap : rect.bottom + gap}px`;
      list.style.left = `${Math.max(edge, Math.min(rect.left, innerWidth - list.offsetWidth - edge))}px`;
    };
    const outside = (event: Event) => {
      const node = event.target as Node;
      if (!control.contains(node) && !list.contains(node)) close();
    };
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      if (list.matches(":popover-open")) list.hidePopover();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  });
  createEffect(activeId, active => { if (active) document.getElementById(active)?.scrollIntoView({ block: "nearest" }); });

  return (
    <>
      <Show when={props.editable} fallback={
        <button type="button" class="choice" data-stay="" ref={el => { control = el; }}
          role="combobox" aria-label={props.label} aria-controls={id} aria-expanded={expanded() ? "true" : "false"} aria-activedescendant={activeId()}
          disabled={props.disabled || !props.options.length} onClick={() => {
            control.focus({ preventScroll: true });
            if (expanded()) close(); else show(Math.max(0, selected()));
          }}>
          <span>{props.options[selected()]?.[1] ?? props.value}</span><Icon name="down" size={14} />
        </button>
      }>
        <input ref={el => { control = el; }} value={props.value} placeholder={props.placeholder} disabled={props.disabled}
          role="combobox" aria-label={props.label} aria-controls={id} aria-expanded={expanded() ? "true" : "false"} aria-activedescendant={activeId()}
          aria-autocomplete="list" autocomplete="off" spellcheck={false} onClick={() => show()}
          onInput={event => {
            const value = event.currentTarget.value;
            props.onChoose(value);
            setFilter(value.toLowerCase());
            show(-1);
          }} />
      </Show>
      <span class="choice-list" id={id} role="listbox" aria-label={props.label} popover="manual" ref={el => { list = el; }}
        onMouseDown={event => event.preventDefault()} onClick={event => event.preventDefault()}>
        <For each={expanded() ? options() : []}>{([value, text, group], i) => (
          <>
            <Show when={group && group !== options()[i() - 1]?.[2]}><span class="choice-group" aria-hidden="true">{group}</span></Show>
            <span role="option" id={`${id}-${i()}`} aria-selected={value === props.value ? "true" : "false"} data-active={at() === i() ? "" : undefined}
              onPointerMove={event => { if (event.pointerType === "mouse") setAt(i()); }} onClick={() => choose(i())}>
              <span>{text}</span><Show when={value === props.value}><Icon name="check" /></Show>
            </span>
          </>
        )}</For>
      </span>
    </>
  );
}
