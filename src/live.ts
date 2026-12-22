import { createSignal } from "solid-js";
import { actionRequest, type ActionArgs, type ActionName } from "../shared/actions";

export type ToastKind = "info" | "success" | "error";
export type ToastItem = { id: number; kind: ToastKind; text: string };

export type ApiTrace = {
  id: number;
  method: string;
  url: string;
  status: number | "pending" | "error";
  ms?: number;
  ts: number;
};

export type LiveEvent = {
  type: "overview" | "drafts" | "job";
  project: string;
  locale?: string;
  jobId?: string;
  ts: number;
};

const writes = { ownedWrite: true };
let nextToastId = 1;
let nextTraceId = 1;

const [toasts, setToasts] = createSignal<ToastItem[]>([], writes);
const [inFlight, setInFlight] = createSignal(0, writes);
const [traces, setTraces] = createSignal<ApiTrace[]>([], writes);
const [liveConnected, setLiveConnected] = createSignal(false, writes);

export { toasts, inFlight, traces, liveConnected };

export function dismissToast(id: number) {
  setToasts(list => list.filter(item => item.id !== id));
}

export function pushToast(text: string, kind: ToastKind = "info") {
  const id = nextToastId++;
  setToasts(list => [...list.slice(-4), { id, kind, text }]);
  const timeout = kind === "error" ? 7000 : 4000;
  setTimeout(() => dismissToast(id), timeout);
}

/** The URL of an action the browser opens itself, such as the sign-in redirect. */
export function actionUrl(name: ActionName): string {
  return actionRequest(name).path;
}

/** Runs an action from shared/actions.ts, the UI's only way to reach the server. Callers annotate the result. */
export async function callAction<N extends ActionName>(name: N, ...[input]: ActionArgs<N>): Promise<any> {
  const { method, path: url, headers, body } = actionRequest(name, input);
  const id = nextTraceId++;
  const started = performance.now();
  setInFlight(n => n + 1);
  setTraces(list => [{ id, method, url, status: "pending" as const, ts: Date.now() }, ...list.slice(0, 19)]);
  try {
    const response = await fetch(url, { method, credentials: "same-origin", headers, body });
    const ms = Math.round(performance.now() - started);
    setTraces(list => list.map(t => (t.id === id ? { ...t, status: response.status, ms } : t)));
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
    return result;
  } catch (err) {
    const ms = Math.round(performance.now() - started);
    setTraces(list => list.map(t => (t.id === id && t.status === "pending" ? { ...t, status: "error", ms } : t)));
    throw err;
  } finally {
    setInFlight(n => Math.max(0, n - 1));
  }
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

export function connectProjectStream(project: string, onEvent: (event: LiveEvent) => void): () => void {
  if (typeof EventSource === "undefined" || !project) return () => {};
  const es = new EventSource(actionRequest("projects.events", { project }).path, { withCredentials: true });
  es.addEventListener("ready", () => setLiveConnected(true));
  es.addEventListener("update", (evt: MessageEvent) => {
    try {
      const parsed = JSON.parse(evt.data) as LiveEvent;
      onEvent(parsed);
    } catch {}
  });
  es.onerror = () => setLiveConnected(false);
  return () => {
    setLiveConnected(false);
    es.close();
  };
}
