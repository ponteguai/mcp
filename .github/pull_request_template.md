## What and why

<!-- What changes, and the problem it solves. Link the issue if there is one. -->

## How it was verified

- [ ] `pnpm typecheck`
- [ ] `pnpm lint`
- [ ] `pnpm test`
- [ ] New behavior has tests, including failure paths

## Checklist

- [ ] Tools stay read-only and keep treating catalog text as data, never as instructions
- [ ] Nothing is written to stdout in stdio mode (stdout carries the protocol)
- [ ] No secrets or personal data in code, logs or error messages
- [ ] README, `.env.example`, `CHANGELOG.md` and the `package.json` version updated when behavior or configuration changed (`node scripts/check-release.mjs` passes)

## Risk and rollout

<!-- New env vars, behavior changes visible to MCP clients, how to roll back. -->
