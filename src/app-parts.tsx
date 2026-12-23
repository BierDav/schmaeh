/** How an app looks wherever it is mentioned: its icon, its name, and how it is doing. */
import { createSignal, Show } from "solid-js";
import { blurColors } from "../shared/blurhash";
import mark from "./assets/mark.svg";
import { projectOf, workspace, type LanguageState, type ProjectState } from "./data";
import { t } from "./i18n";
import { project as ownProject } from "./i18n/catalog";
import { actionUrl } from "./live";
import { plateFor } from "./plate";
import { toLook, waiting } from "./report";
import { projectUrl } from "./router";
import { projectName, tn } from "./ui";

/** Pictures this page has shown before, with the plate they need. They are there at once and need no blur again. */
const seen = new Map<string, string>();

function plateOf(picture: HTMLImageElement): string {
  const size = 24, canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  if (!pen) return "";
  canvas.width = canvas.height = size;
  pen.drawImage(picture, 0, 0, size, size);
  return plateFor(pen.getImageData(0, 0, size, size).data);
}

/** A picture that starts as its colours and gets sharp when it has loaded. */
function Picture(props: { src: string; blurhash: string }) {
  const [shown, setShown] = createSignal(seen.has(props.src), { ownedWrite: true });
  const show = (picture: HTMLImageElement) => { if (!seen.has(props.src)) seen.set(props.src, plateOf(picture)); setShown(true); };
  return (
    <>
      <Show when={!shown() && blurColors(props.blurhash)}>{rows => <i style={{ "background-image": rows().map(colors => `linear-gradient(90deg, ${colors.join(", ")})`).join(", ") }} />}</Show>
      <img src={props.src} alt="" decoding="async" draggable={false} data-shown={shown() ? "" : undefined} data-plate={shown() && seen.get(props.src) || undefined} ref={el => { if (el.complete && el.naturalWidth) show(el); }} onLoad={event => show(event.currentTarget)} />
    </>
  );
}

/** The icon of an app from its repository, or its first letter. Beside its name, so it says nothing to screen readers. */
export function AppIcon(props: { project: string }) {
  const icon = () => projectOf(props.project)?.icon;
  // The server brings the texts of Schmäh itself along, without a repository that could have an icon.
  const own = () => props.project === ownProject;
  return (
    <span class={["app-icon", { letter: !icon() && !own() }]} aria-hidden="true">
      <Show when={icon()?.blob} keyed fallback={own() ? <img src={mark} alt="" data-shown="" /> : projectName(props.project).slice(0, 1)}>
        {blob => <Picture src={actionUrl("icons.picture", { project: props.project, blob })} blurhash={icon()!.blurhash} />}
      </Show>
    </span>
  );
}

/** Says which app something belongs to. */
export function AppName(props: { project: string; link?: boolean }) {
  const inside = () => <><AppIcon project={props.project} /><span>{projectName(props.project)}</span></>;
  return <Show when={props.link} fallback={<span class="app-name">{inside()}</span>}><a class="app-name" href={projectUrl(props.project)}>{inside()}</a></Show>;
}

/** How an app or one of its languages is doing, in a single mark: what failed counts more than what is worth a look. */
export function Mark(props: { project: ProjectState; languages: LanguageState[]; app?: boolean }) {
  const sum = (count: (language: LanguageState) => number) => props.languages.reduce((all, language) => all + count(language), 0);
  const look = () => sum(language => waiting(workspace()!, props.project.project, language));
  const put = () => sum(language => (language.run ? 0 : toLook(language)));
  const missing = () => sum(language => language.missing);
  return (
    <>{
      props.app && props.project.problem ? <span class="badge failed" role="img" aria-label={t("gitTrouble")}>!</span>
        : props.languages.some(language => language.problem && !language.run) ? <span class="badge failed" role="img" aria-label={t("markTrouble")}>!</span>
        : look() ? <span class="badge" title={tn("statusLook", look())}>{look().toLocaleString()}</span>
        : props.languages.some(language => language.run) ? <span class="busy" role="img" aria-label={t("aiWriting")} />
        : put() ? <span class="badge quiet" title={tn("statusLook", put())}>{put().toLocaleString()}</span>
        : missing() ? <span class="lacking" title={tn("statusMissing", missing())} aria-label={tn("statusMissing", missing())} role="img">{missing().toLocaleString()}</span> : null
    }</>
  );
}
