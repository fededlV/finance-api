# ADR-0002: Local-Only Sentinel `database_id` for `[env.local]` D1

- **Status:** Accepted
- **Date:** `2026-12-14`
- **Spec:** [specs/env-local-d1-isolation/spec.md](../../specs/env-local-d1-isolation/spec.md)

## Context

`[[env.local.d1_databases]]` in `wrangler.toml` declared `database_name = "misfinanzas-db-local"` but reused the production `database_id`. Any raw `wrangler` command with `--env local --remote` (`d1 execute`, `d1 migrations apply`, `dev --remote`) therefore read and wrote production data. `scripts/seed-d1.sh` guards only its own invocations. The P1.1 production rollout involves hand-run `wrangler` commands, so the collision must be removed first.

## Decision

1. Set the `env.local` `database_id` to the fixed sentinel `00000000-0000-4000-8000-000000000000`. It is a syntactically valid UUIDv4 that no Cloudflare-issued (random) ID can match, so `--env local --remote` fails closed. Confirmed on `2026-12-16` with a read-only query: the Cloudflare API answered that the database could not be found (code `7404`). `--env local --local` keeps working, because Miniflare only uses the ID to name the local SQLite file.
2. Add a static guard, `scripts/check-wrangler-db-isolation.sh`, run by `make lint` (and therefore CI). It requires the production, preview, and local IDs to be present, single, non-empty, and pairwise distinct, and the local ID to equal the sentinel. Comparison is case-insensitive, and only double-quoted values are accepted. `preview_database_id` is rejected in `env.local` and `env.preview`, because Wrangler uses it as the database for `wrangler dev` and it could point back to production. It never prints an ID. Synthetic-fixture self-tests run in `make test`.

## Alternatives Considered

- **Create a real remote `misfinanzas-db-local`:** rejected. It adds cloud state nobody maintains, and `--remote` would then silently succeed against it instead of failing.
- **Rely on documentation and `AGENTS.md` rules only:** rejected. Raw `wrangler` commands are unguarded, and a later edit could reintroduce the collision unnoticed.
- **Remove the `env.local` D1 binding:** rejected. `wrangler dev --env local`, local migrations, `seed-d1.sh --env local`, and `vitest.config.ts` (`environment: 'local'`) depend on it.
- **Omit `database_id` from `env.local`:** rejected. The guard could not tell an intentional omission from a mistake, and the config would not state why the ID is absent.
- **Use a non-UUID placeholder (for example `local-only`):** rejected. A UUID-shaped value stays valid if tooling validates the format, and the fixed sentinel is just as easy to check.

## Consequences

- **Positive:** `--env local --remote` can no longer reach production; regressions fail `make lint` in CI; no cloud resource is created; no runtime or type change (binding name `financeDB` is unchanged).
- **Negative:** Existing local data is orphaned, because the local SQLite file name derives from the ID. The old file stays on disk, and developers rebuild once with `npx wrangler d1 migrations apply misfinanzas-db-local --env local --local` and `./scripts/seed-d1.sh --env local`.
- **Unchanged risk:** Commands without `--env` still target the production binding; this remains governed by `AGENTS.md` (explicit `--env` and Ask First for `--remote` against `misfinanzas-db`).
- **Constraint:** The guard supports one D1 binding per section. Adding a second one requires updating the guard.
- **Rollback:** Revert the guard, the `wrangler.toml` change, and the docs together, and mark this ADR as superseded. Reverting only `wrangler.toml` breaks `make lint` and CI. A rollback restores the collision, so do it only together with a stop on `--env local --remote` usage. No remote state changes.
