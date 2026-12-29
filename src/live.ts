import { createSignal } from "solid-js";
import { actionRequest, type ActionArgs, type ActionName } from "../shared/actions";
import { t } from "./i18n";

export type ToastKind = "info" | "success" | "error";
/** Something that just happened, with the way back when there is one. */
export type ToastItem = { id: number; kind: ToastKind; text: string; undo?: { label: string; run: () => void; during?: () => boolean } };

/** The server's answer to a request it refused. `problem` is a code from server/problems.ts. */
export class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly problem?: string) { super(message); }
}

export type LiveEvent = {
  type: "overview" | "drafts" | "job";
  project: string;
  locale?: string;
  jobId?: string;
  ts: number;
};

const writes = { ownedWrite: true };
let nextToastId = 1;

const [toasts, setToasts] = createSignal<(ToastItem & { leaving?: boolean })[]>([], writes);
const [liveConnected, setLiveConnected] = createSignal(false, writes);

export { toasts, liveConnected };

let lastUndo: { run: () => void; id: number; at: number } | undefined;
/** Takes back the last thing that offered it, also when its message is gone. */
export function undoLast(): boolean {
  if (!lastUndo || Date.now() - lastUndo.at > 300_000) return false;
  const { run, id } = lastUndo;
  lastUndo = undefined;
  dismissToast(id);
  run();
  return true;
}

export function dismissToast(id: number) {
  const active = toasts()[0];
  if (!active || active.id !== id || active.leaving) return;
  setToasts([{ ...active, leaving: true }]);
  setTimeout(() => setToasts(list => list.filter(item => item.id !== id)), 180);
}

export function pushToast(text: string, kind: ToastKind = "info", undo?: ToastItem["undo"]) {
  const id = nextToastId++;
  if (undo && !undo.during) lastUndo = { run: undo.run, id, at: Date.now() };
  // Only the latest message is interactive. Let its predecessor finish fading out.
  const previous = toasts()[0];
  if (previous) dismissToast(previous.id);
  setToasts(list => [{ id, kind, text, undo }, ...list]);
  setTimeout(() => dismissToast(id), kind === "error" || undo ? 9000 : 4500);
}

/** The URL of an action the browser opens itself, such as the sign-in redirect or a picture. */
export function actionUrl<N extends ActionName>(name: N, ...[input]: ActionArgs<N>): string {
  return actionRequest(name, input).path;
}

/** Runs an action from shared/actions.ts, the UI's only way to reach the server. Callers annotate the result. */
export async function callAction<N extends ActionName>(name: N, ...[input]: ActionArgs<N>): Promise<any> {
  const { method, path: url, headers, body } = actionRequest(name, input);
  // A browser's own words for "no connection" help nobody.
  const response = await fetch(url, { method, credentials: "same-origin", headers, body }).catch(() => { throw new RequestError(t("unreachable"), 0); });
  const result = await response.json().catch(() => (response.status >= 500 ? { error: t("unreachable") } : {}));
  if (!response.ok) throw new RequestError(result.error ?? `HTTP ${response.status}`, response.status, result.problem);
  return result;
}

/** Runs one task at a time. Calls made while it runs collapse into a single run afterwards. */
export function coalesce(task: () => Promise<unknown>): () => void {
  let running = false;
  let again = false;
  return () => {
    again = true;
    if (running) return;
    running = true;
    void (async () => {
      while (again) {
        again = false;
        try { await task(); } catch {}
      }
      running = false;
    })();
  };
}

/** Follows the changes of every project until the returned function is called. */
export function followChanges(onEvent: (event: LiveEvent) => void, onReconnect: () => void): () => void {
  if (typeof EventSource === "undefined") return () => {};
  const source = new EventSource(actionUrl("workspace.events"), { withCredentials: true });
  let lost = false;
  source.addEventListener("ready", () => {
    setLiveConnected(true);
    if (lost) onReconnect();
    lost = false;
  });
  source.addEventListener("update", (message: MessageEvent) => {
    try { onEvent(JSON.parse(message.data) as LiveEvent); } catch {}
  });
  source.onerror = () => { lost = true; setLiveConnected(false); };
  return () => { setLiveConnected(false); source.close(); };
}
