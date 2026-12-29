import { onSettled, Show } from "solid-js";
import { t } from "./i18n";
import { dismissToast, undoLast, type ToastItem } from "./live";
import { Icon, Kbd, mod } from "./ui";

/** Only the newest toast accepts input. Its clock pauses while someone reads it or reaches for Undo. */
export function Toast(props: { item: ToastItem & { leaving?: boolean } }) {
  let card!: HTMLDivElement;
  const dismiss = () => dismissToast(props.item.id);
  onSettled(() => {
    const { kind, undo } = props.item;
    let remaining = kind === "error" ? 12000 : undo ? 9000 : 6000;
    let since = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        remaining -= performance.now() - since;
        timer = undefined;
      }
      if (document.hidden || card.matches(":focus-within") || (matchMedia("(hover: hover)").matches && card.matches(":hover"))) return;
      since = performance.now();
      timer = setTimeout(dismiss, remaining);
    };
    const refresh = () => queueMicrotask(update);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      dismiss();
    };
    const events = ["mouseenter", "mouseleave", "focusin", "focusout"];
    for (const type of events) card.addEventListener(type, refresh);
    card.addEventListener("keydown", escape);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      clearTimeout(timer);
      for (const type of events) card.removeEventListener(type, refresh);
      card.removeEventListener("keydown", escape);
      document.removeEventListener("visibilitychange", update);
    };
  });

  return (
    <div class="toast" ref={el => { card = el; }} data-kind={props.item.kind}
      inert={props.item.leaving} aria-hidden={props.item.leaving ? "true" : undefined}>
      <span class="toast-mark" aria-hidden="true">
        <Show when={props.item.kind === "success"} fallback={props.item.kind === "error" ? "!" : "i"}><Icon name="check" size={13} /></Show>
      </span>
      <span class="toast-text">{props.item.text}</span>
      <button type="button" class="toast-close" aria-label={t("close")} onClick={dismiss}><Icon name="close" size={14} /></button>
      <Show when={props.item.undo}>{undo => (
        <button type="button" class="toast-action" onClick={() => {
          if (undo().during || !undoLast()) { dismiss(); undo().run(); }
        }}>
          {undo().label}
          <Show when={!undo().during}><Kbd keys={`${mod} Z`} /></Show>
        </button>
      )}</Show>
    </div>
  );
}
