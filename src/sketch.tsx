import { createMemo, For, Show } from "solid-js";
import type { Role, Text } from "../shared/texts";
import { sceneFor, type SceneItem } from "./scene";
import { t } from "./i18n";
import { Said } from "./ui";

const elementOf: Record<Role, string> = {
  title: "sk-title", subject: "sk-title", body: "sk-body", action: "sk-button", secondary: "sk-button quiet", label: "sk-label", placeholder: "sk-field",
  error: "sk-error", hint: "sk-hint", nav: "sk-nav", item: "sk-item",
};

/** One text in its likely surroundings. [value] is what it says right now, saved or not. */
export function Sketch(props: {
  texts: readonly Text[]; text: Text; value: string; lang: string; sourceLang: string; count?: number;
  /** Other values than the saved ones, e.g. in a changed voice. */
  read?: (text: Text) => string | null;
  onOpen?: (key: string) => void;
}) {
  const scene = createMemo(() => sceneFor(props.texts, props.text));
  const valueOf = (text: Text) => (text.key === props.text.key ? props.value : props.read ? props.read(text) : text.value);
  const element = (item: SceneItem) => {
    const here = () => item.text.key === props.text.key;
    const own = () => valueOf(item.text);
    const shown = () => own() || item.text.parentValue || item.text.source;
    const content = () => <Said kind={item.text.kind} value={shown()} count={props.count} lang={own() ? props.lang : props.sourceLang} />;
    return (
      <Show
        when={props.onOpen && !here()}
        fallback={<span class={["sk", elementOf[item.role], { here: here(), missing: !own() }]}>{content()}</span>}
      >
        <button type="button" tabindex="-1" class={["sk", elementOf[item.role], { missing: !own() }]} onClick={() => props.onOpen?.(item.text.key)}>{content()}</button>
      </Show>
    );
  };
  return (
    <figure class="sketch">
      <div class={["scene", `scene-${scene().kind}`]}>
        <For each={scene().items} keyed={item => item.text.key}>{item => <>{element(item())}</>}</For>
      </div>
      <figcaption>{scene().kind === "alone" ? t("sketchAlone") : t("sketchCaption")}</figcaption>
    </figure>
  );
}
