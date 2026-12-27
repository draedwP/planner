# Planner

A private, single-user planner for two Macs and a phone. Help the user pick one action, start it and finish the day without losing deadlines.

## First review

The first feature branch implements the rules for applying an explicit answer to a daily check-in. The interface, storage and scheduled messages are still to come. On the feature branch use Node.js 24 and run `node --test test/*.test.ts`. No package install or credentials are needed.

## How to collaborate

One developer makes a small pull request. The other reviews it against [the product brief](docs/brief.md), adds a regression test for any confirmed defect and proposes a fix. Swap roles for the next change. See [the working agreement](AGENTS.md). Use fictitious data in the repository and keep the live planner private.

- **Claude reviewing Codex:** open the PR in Claude Code on the web. Ask it to read the diff against main and run the tests. If it finds a reproducible bug, ask for a fix on a new branch based on that PR. Target the original branch with the fix PR.
- **Codex reviewing Claude:** link the PR in a Codex session and request the same review. Where GitHub code review is enabled, a PR comment with `@codex review` requests a review. A review alone does not apply changes.
- **Owner:** inspect the findings and test results. Merge the reviewed fixes, then the feature when ready. Live access and automated reviews are configured separately.

No AI API keys, auto-merge, deployment jobs or scheduled agent calls are used by this starter. The pull request test uses a standard GitHub Actions runner and counts toward the account's Actions allowance.
