/** Why something failed, as a code that tells people what to do. The UI has a sentence for each. */
export type Problem =
  | "ai_missing" | "ai_key" | "ai_limit" | "ai_down" | "ai_failed"
  | "git_login" | "git_missing" | "git_file" | "git_down"
  | "icon_unreadable" | "interrupted" | "unknown";

/** An error whose cause is known where it happens. */
export class ProblemError extends Error {
  constructor(readonly problem: Problem, message: string) { super(message); }
}

export const NO_AI = "Configure an AI proxy and model in your account settings (or CLIPROXY_* on the server) to run AI translation";

/** What went wrong while talking to the AI service. */
export function aiProblem(cause: unknown): Problem {
  if (cause instanceof ProblemError) return cause.problem;
  const status = Number(/HTTP (\d{3})/.exec(cause instanceof Error ? cause.message : "")?.[1] ?? 0);
  if (status === 401 || status === 403) return "ai_key";
  if (status === 429) return "ai_limit";
  if (status >= 500 || status === 404) return "ai_down";
  const name = cause instanceof Error ? `${cause.name} ${cause.message}` : "";
  return /Timeout|Abort|connect|fetch|socket|network|refused/i.test(name) ? "ai_down" : "ai_failed";
}

export const problemOf = (cause: unknown): Problem => (cause instanceof ProblemError ? cause.problem : "unknown");
