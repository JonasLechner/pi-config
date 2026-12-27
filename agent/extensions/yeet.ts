import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const YEET_PROMPT = `Commit and push the current repository changes.

Steps:
1. Check the current repository, branch, remote and working tree. Stage changes with \`git add -A\` and inspect the staged diff and any earlier unpushed commits. Run required repository checks.
2. Write a concise, accurate commit message without a prefix. If nothing is staged, do not create an empty commit.
3. For routine, expected changes, commit and push immediately in the same turn. Do not ask for confirmation or pause for message approval. A normal push to main or master is not by itself unusual.
4. Pause before committing or pushing only if review was requested or something is unusual: unrelated files, unexpected outgoing commits, destructive changes, breaking changes, security-sensitive changes, failed checks, or an unclear destination. Explain the specific concern and show the proposed message. Ask: "Reply y or yes to commit and push, or provide an edited message." Wait for explicit approval (case-insensitive) or an edited message, then use the exact accepted message. Never publish secrets, force-push or bypass repository safeguards.
5. Push to the current branch's remote.
   - If the current branch does not have an upstream remote branch, create one by pushing with upstream tracking.
   - If this repository has no git remotes configured, do not push.
6. After pushing, report the commit hash, message and remote URL.
   - If the current branch is \`main\` or \`master\`, output the normal remote repository URL.
   - Otherwise, output a URL to create a pull request from the pushed branch into the repository's primary branch (\`main\` if it exists, otherwise \`master\`).
   - Convert SSH git remotes like \`git@github.com:owner/repo.git\` to HTTPS URLs when printing.`;

export default function (pi: ExtensionAPI) {
  pi.registerCommand("yeet", {
    description: "Stage, commit and push routine changes; ask before unusual pushes",
    handler: async (args, ctx) => {
      const prompt = args?.trim()
        ? `${YEET_PROMPT}\n\nAdditional instructions from the user:\n${args.trim()}`
        : YEET_PROMPT;

      if (ctx.isIdle()) {
        pi.sendUserMessage(prompt);
      } else {
        pi.sendUserMessage(prompt, { deliverAs: "followUp" });
        ctx.ui.notify("Queued /yeet as a follow-up", "info");
      }
    },
  });
}
