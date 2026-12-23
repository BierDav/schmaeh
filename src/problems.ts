/** What a failure means and what to do about it, for every code in server/problems.ts. */
import type { Problem } from "../server/problems";
import { t } from "./i18n";

export type Explained = {
  what: string;
  /** What helps: trying again, or a page where the cause can be fixed. */
  help: "retry" | "account" | "signin" | "settings";
  todo: string;
};

export function problemText(code: string, args: { repo?: string } = {}): Explained {
  const repo = args.repo ?? t("problemTheRepo");
  switch (code as Problem) {
    case "ai_missing": return { what: t("problemAiMissing"), todo: t("problemAiMissingTodo"), help: "account" };
    case "ai_key": return { what: t("problemAiKey"), todo: t("problemAiKeyTodo"), help: "account" };
    case "ai_limit": return { what: t("problemAiLimit"), todo: t("problemAiLimitTodo"), help: "retry" };
    case "ai_down": return { what: t("problemAiDown"), todo: t("problemAiDownTodo"), help: "retry" };
    case "ai_failed": return { what: t("problemAiFailed"), todo: t("problemAiFailedTodo"), help: "retry" };
    case "git_login": return { what: t("problemGitLogin", { repo }), todo: t("problemGitLoginTodo"), help: "signin" };
    case "git_missing": return { what: t("problemGitMissing", { repo }), todo: t("problemGitMissingTodo"), help: "settings" };
    case "git_file": return { what: t("problemGitFile", { repo }), todo: t("problemGitFileTodo"), help: "settings" };
    case "git_down": return { what: t("problemGitDown"), todo: t("problemGitDownTodo"), help: "retry" };
    case "icon_unreadable": return { what: t("problemIcon"), todo: t("problemIconTodo"), help: "settings" };
    case "interrupted": return { what: t("problemInterrupted"), todo: t("problemInterruptedTodo"), help: "retry" };
    default: return { what: t("problemUnknown"), todo: t("problemUnknownTodo"), help: "retry" };
  }
}
