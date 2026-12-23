export type ProjectEvent = {
  type: "overview" | "drafts" | "job";
  project: string;
  locale?: string;
  jobId?: string;
  ts: number;
};

type Listener = (event: ProjectEvent) => void;

const listeners = new Map<string, Set<Listener>>();
/** Listens to every project. */
export const EVERY_PROJECT = "*";

export function emitProjectEvent(project: string, event: Omit<ProjectEvent, "project" | "ts">) {
  const payload: ProjectEvent = { ...event, project, ts: Date.now() };
  for (const fn of [...listeners.get(project) ?? [], ...listeners.get(EVERY_PROJECT) ?? []]) {
    try { fn(payload); } catch {}
  }
}

export function subscribeProjectEvents(project: string, listener: Listener): () => void {
  let set = listeners.get(project);
  if (!set) {
    set = new Set();
    listeners.set(project, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set?.size === 0) listeners.delete(project);
  };
}
