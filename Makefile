# Unified 10-Verb Command Contract (Makefile fallback)
# Auto-wired from detected project manifests; replace remaining TODOs as needed.
# TODO verbs exit non-zero on purpose so they can never be reported as passing.

SHELL := /usr/bin/env bash
.SHELLFLAGS := -euo pipefail -c

.PHONY: help setup lint fmt fmt-fix test test-diff build scan e2e release doctor

help:
	@echo 'Available targets: setup lint fmt fmt-fix test test-diff build scan e2e release doctor'

setup:
	npm ci

# Lint (oxlint) + TypeScript typecheck + wrangler.toml D1 isolation guard.
lint:
	npm run lint
	npm run typecheck
	./scripts/check-wrangler-db-isolation.sh

fmt:
	npm run fmt:check

fmt-fix:
	npm run fmt

test:
	npm test
	./scripts/test-seed-d1.sh
	./scripts/test-wrangler-db-isolation.sh

test-diff:
	npm run test:diff

# Bundles the Worker without uploading anything to Cloudflare.
build:
	npx --no-install wrangler deploy --env="" --dry-run --outdir .wrangler/dry-run

# SCA on production dependencies (baseline-gated via .github/sca-baseline.json; CI adds Gitleaks + CodeQL).
scan:
	./scripts/sca-gate.sh

e2e:
	@echo "TODO: configure 'e2e' (pending spec after 'test' exists)" >&2; exit 1

# Dry-run only. The real production deploy is 'npm run deploy' and requires explicit human approval.
release: lint build
	@echo "Release dry-run OK. Production deploy: 'npm run deploy' (human-authorized only)."

# ai-workflow doctor exit 3 = warnings only (e.g. TODO verbs); fail only on real failures.
doctor:
	node --version
	npx --no-install wrangler --version
	ai-workflow doctor --project . || [ $$? -eq 3 ]
