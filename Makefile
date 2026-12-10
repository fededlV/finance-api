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

# Typecheck only until a linter (e.g. Biome) is adopted.
lint:
	npm run typecheck

fmt:
	@echo "TODO: configure 'fmt' (pending spec: adopt Biome or Prettier)" >&2; exit 1

fmt-fix:
	@echo "TODO: configure 'fmt-fix' (pending spec: adopt Biome or Prettier)" >&2; exit 1

test:
	@echo "TODO: configure 'test' (pending spec: characterization-tests with Vitest + @cloudflare/vitest-pool-workers)" >&2; exit 1

test-diff:
	@echo "TODO: configure 'test-diff' (depends on 'test')" >&2; exit 1

# Bundles the Worker without uploading anything to Cloudflare.
build:
	npx --no-install wrangler deploy --env="" --dry-run --outdir .wrangler/dry-run

# SCA on production dependencies. Secret scanning / SAST not configured yet.
scan:
	npm audit --omit=dev --audit-level=high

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
