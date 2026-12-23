/**
 * The scrollbar of the whole app: one thumb for what is under the pointer or has just moved. The browser still does the scrolling, so
 * wheel, keys and touch work as always, and because the thumb lies above the page it takes no room and nothing shifts when it comes.
 */
import { onSettled } from "solid-js";

const SHORTEST = 36, WIDTH = 14, LINGERS = 900;

/** What scrolls here, which is the page if nothing closer does. Behind an open dialog nothing should move. */
function areaOf(from: Element | null) {
  for (let el = from; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    if (el.tagName === "DIALOG") return undefined;
  }
  return document.documentElement;
}

export function Scrollbar() {
  let bar!: HTMLDivElement, home: Element;
  let area: Element | undefined, over: Element | undefined, held: { y: number; top: number } | undefined;
  let frame = 0, timer = 0;

  /** Where the thumb can go: along the area, and along the page only from below the bar on top. */
  const track = () => {
    const page = area === document.documentElement, box = area!.getBoundingClientRect();
    const top = page ? document.querySelector(".top")?.getBoundingClientRect().bottom ?? 0 : box.top + area!.clientTop;
    const room = page ? innerHeight - top : area!.clientHeight, hidden = area!.scrollHeight - area!.clientHeight;
    const length = Math.max(SHORTEST, room * area!.clientHeight / area!.scrollHeight);
    return { top, right: page ? area!.clientWidth : box.left + area!.clientLeft + area!.clientWidth, length, hidden, travel: room - length };
  };
  const place = () => {
    frame = 0;
    const at = area?.isConnected ? track() : undefined;
    const shown = Boolean(at && at.hidden > 0 && at.travel > 0);
    bar.toggleAttribute("data-shown", shown);
    if (!at || !shown) return;
    // A dialog lies above everything else, so the thumb has to be in it.
    const layer = area!.closest("dialog") ?? home;
    if (bar.parentElement !== layer) layer.append(bar);
    bar.style.height = `${at.length}px`;
    bar.style.zIndex = area!.closest(".top, .rail") ? "55" : "";
    bar.style.translate = `${at.right - WIDTH}px ${at.top + at.travel * Math.min(1, Math.max(0, area!.scrollTop / at.hidden))}px`;
  };
  const later = () => { frame ||= requestAnimationFrame(place); };
  const sizes = new ResizeObserver(later), contents = new MutationObserver(later);
  const show = (next: Element | undefined) => {
    if (next !== area) {
      area = next;
      sizes.disconnect(); contents.disconnect();
      if (next) { sizes.observe(next); contents.observe(next === document.documentElement ? document.body : next, { childList: true, characterData: true, subtree: true, attributeFilter: ["open", "hidden"] }); }
    }
    clearTimeout(timer);
    if (next !== over && !held) timer = window.setTimeout(() => show(over), LINGERS);
    later();
  };

  onSettled(() => {
    home = bar.parentElement!;
    const onOver = (event: PointerEvent) => { if (!held && event.target !== bar && event.pointerType !== "touch") show(over = areaOf(event.target as Element)); };
    const onLeave = () => { if (!held) show(over = undefined); };
    const onScroll = (event: Event) => { if (!held) show(areaOf(event.target === document ? document.documentElement : event.target as Element)); else later(); };
    document.addEventListener("pointerover", onOver);
    document.documentElement.addEventListener("pointerleave", onLeave);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", later);
    return () => {
      document.removeEventListener("pointerover", onOver);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", later);
      sizes.disconnect(); contents.disconnect(); clearTimeout(timer); cancelAnimationFrame(frame);
    };
  });

  const release = () => { held = undefined; bar.removeAttribute("data-held"); };
  return (
    <div
      class="scrollbar" aria-hidden="true" ref={el => { bar = el; }}
      // What was being typed in keeps the focus.
      onMouseDown={event => event.preventDefault()}
      onPointerDown={event => {
        if (event.button || !area) return;
        bar.setPointerCapture(event.pointerId);
        bar.setAttribute("data-held", "");
        held = { y: event.clientY, top: area.scrollTop };
      }}
      onPointerMove={event => { if (held && area) { const { hidden, travel } = track(); area.scrollTop = held.top + (event.clientY - held.y) * hidden / travel; } }}
      onPointerUp={release} onLostPointerCapture={release}
      onWheel={event => area?.scrollBy(0, event.deltaY * (event.deltaMode ? 20 : 1))}
    />
  );
}
