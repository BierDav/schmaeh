/** A handful of texts, one at a time, one question each. */
import { createEffect, createMemo, createSignal, onCleanup, Show, untrack } from "solid-js";
import { languageOf, loadTexts, textsError, textsOf, unsentTexts } from "../data";
import { Desk, type Outcome } from "../desk";
import { t } from "../i18n";
import { showKeys } from "../keys";
import { pushToast } from "../live";
import mark from "../assets/mark.svg";
import { go, roundUrl, route, textsUrl, type RoundOf } from "../router";
import { Failed, Icon, Kbd, Notice, Sign, tn, Waiting } from "../ui";
import { matches } from "./texts";

const writes = { ownedWrite: true };

export function RoundPage(props: { project: string; locale: string }) {
  const of = (): RoundOf => { const asked = route().query.get("of"); return asked === "missing" || asked === "unread" || asked === "all" ? asked : "look"; };
  const list = () => textsOf(props.project, props.locale);
  const language = () => languageOf(props.project, props.locale);
  const [decided, setDecided] = createSignal<Record<string, Outcome>>({}, writes);
  const [over, setOver] = createSignal(false, writes);
  createEffect(() => [props.project, props.locale] as const, ([project, locale]) => { void loadTexts(project, locale); });

  // Chosen once: a text must not disappear from the round because it was dealt with.
  let fixed: string[] | undefined;
  const [restarts, setRestarts] = createSignal(0, writes);
  const queue = createMemo((): string[] => {
    const texts = list()?.texts;
    restarts();
    if (!texts) return [];
    if (!fixed) {
      const asked = route().query.get("text");
      fixed = texts.filter(text => matches[of()](text) || text.key === asked)
        // Texts that only have to be judged come before the ones that have to be written.
        .sort((a, b) => Number(a.value === null) - Number(b.value === null)).map(text => text.key);
    }
    return fixed;
  });
  const at = () => { const index = queue().indexOf(route().query.get("text") ?? ""); return index < 0 ? 0 : index; };
  const text = createMemo(() => list()?.texts.find(item => item.key === queue()[at()]));
  const tally = (how: Outcome) => Object.values(decided()).filter(item => item === how).length;

  function done(how: Outcome) {
    const key = queue()[at()]!;
    // Passing a text again that was dealt with before does not undo that.
    setDecided(all => ({ ...all, [key]: how === "skipped" ? all[key] ?? how : how }));
    const next = queue()[at() + 1];
    if (next) go(roundUrl(props.project, props.locale, of(), next), { replace: true });
    else setOver(true);
  }
  const back = () => { const before = queue()[at() - 1]; if (over()) setOver(false); else if (before) go(roundUrl(props.project, props.locale, of(), before), { replace: true }); };
  /** Another round with only the skipped ones. */
  const again = () => {
    fixed = queue().filter(key => decided()[key] === "skipped");
    const [next] = fixed;
    setDecided({});
    setRestarts(count => count + 1);
    setOver(false);
    go(roundUrl(props.project, props.locale, of(), next), { replace: true });
  };
  // Taking something back leads to its text, also when the round was over.
  createEffect(() => route().query.get("text"), () => { setOver(false); });
  // Leaving must not look like losing. Today shows the text itself.
  onCleanup(() => untrack(() => {
    if (route().parts.length && unsentTexts().some(item => item.project === props.project && item.locale === props.locale && queue().includes(item.key))) pushToast(t("draftKept"));
  }));
  const list_ = () => textsUrl(props.project, props.locale, of() === "all" ? {} : { show: of() });

  return (
    <div class="round">
      <header class="round-head">
        <a class="button plain" href={list_()} aria-label={t("endRound")}><Icon name="close" /><span>{t("endRound")}</span></a>
        <p><Sign project={props.project} link /> <span>{language()?.name ?? props.locale}</span></p>
        <Show when={queue().length}>
          <p class="round-count">
            <button type="button" class="plain" disabled={!over() && at() === 0} aria-label={t("previousText")} onClick={back}><Icon name="back" /></button>
            {over() ? t("roundDone") : t("roundCount", { at: at() + 1, total: queue().length })}
            <button type="button" class="plain only-keys" onClick={showKeys}>{t("keysTitle")}<Kbd keys="?" /></button>
          </p>
        </Show>
        <span class="round-bar" aria-hidden="true"><span style={{ width: `${queue().length ? ((over() ? queue().length : at()) / queue().length) * 100 : 0}%` }} /></span>
      </header>
      <Show when={list()} fallback={<Show when={textsError(props.project, props.locale)} fallback={<Waiting lines={6} />}><Failed what={textsError(props.project, props.locale)} retry={() => void loadTexts(props.project, props.locale)} /></Show>}>
        <Show when={queue().length} fallback={<Notice title={t("nothingLeft")} action={<><a class="button primary" href="/">{t("toToday")}</a><a class="button" href={textsUrl(props.project, props.locale)}>{t("allTexts")}</a></>}>{t("nothingLeftText")}</Notice>}>
          <Show when={!over()} fallback={
            <section class="round-end">
              <img src={mark} alt="" width="76" height="76" />
              <h1>{tn("roundOver", Object.keys(decided()).length)}</h1>
              <ul>
                <Show when={tally("kept")}>{amount => <li><strong>{amount()}</strong> {tn("roundKept", amount())}</li>}</Show>
                <Show when={tally("changed")}>{amount => <li><strong>{amount()}</strong> {tn("roundChanged", amount())}</li>}</Show>
                <Show when={tally("skipped")}>{amount => <li><strong>{amount()}</strong> {tn("roundSkipped", amount())} <button type="button" class="link" onClick={again}>{t("roundAgain")}</button></li>}</Show>
              </ul>
              <div class="actions">
                <a class="button primary" href="/" ref={el => { requestAnimationFrame(() => el.focus({ preventScroll: true })); }}>{t("toToday")}</a>
                <Show when={of() === "look" && language()?.unseen}>{amount => <a class="button" href={textsUrl(props.project, props.locale, { show: "unread" })}>{tn("readRest", amount())}</a>}</Show>
              </div>
            </section>
          }>
            <Show when={text()?.key} keyed>
              {_key => <Show when={text()}>{item => <Desk round writing={of() === "missing"} project={props.project} list={list()!} text={item()} onDone={done} onBack={back} onLeave={() => go(list_())} />}</Show>}
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
