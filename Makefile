PORT ?= 8080

.PHONY: run fetch serve test
run: fetch serve

fetch: ## download the bundle of the latest successful build into dist/
	./scripts/fetch.sh

serve: ## serve dist/ on http://localhost:$(PORT)
	node scripts/serve.mjs $(PORT)

test:
	node --test scripts/*.test.mjs
