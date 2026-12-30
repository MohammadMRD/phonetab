# PhoneTab: Android apps in a browser tab
PORT ?= 8080

.PHONY: help run fetch serve test
help: ## show this help
	@echo "PhoneTab: Android apps in a browser tab"; sed -n 's/^\([a-z]*\):.*## /  make \1\t/p' Makefile

run: fetch serve ## fetch, then serve

fetch: ## download the bundle of the latest successful build into dist/
	./scripts/fetch.sh

serve: ## serve dist/ on http://localhost:$(PORT)
	node scripts/serve.mjs $(PORT)

test: ## test the local server
	node --test scripts/*.test.mjs
