# PhoneTab: Android apps in a browser tab
PORT ?= 8080
NPM = npm --prefix web

.PHONY: help run dev fetch runtime microg publish build serve check
help: ## show this help
	@echo "PhoneTab: Android apps in a browser tab"; sed -n 's/^\([a-z]*\):.*## /  make \1\t/p' Makefile

run: fetch build serve ## fetch the runtime, build the page and serve it

dev: web/node_modules ## work on the page: http://localhost:5173, with the runtime in dist/ or else the stand-in
	$(NPM) run dev

fetch: ## download the runtime of the latest successful build into dist/
	./scripts/fetch.sh

runtime: ## compile the runtime with the changes in runtime/ in Docker
	./scripts/build.sh

microg: ## fetch microG, which the page then offers as a switch (110 MB to load, 28 MB to keep)
	./scripts/microg.sh

build: web/node_modules ## build the page with the runtime into web/dist/
	$(NPM) run build

serve: ## serve web/dist/ on http://localhost:$(PORT)
	$(NPM) run preview -- --port $(PORT) --strictPort

publish: web/node_modules ## put the page on GitHub Pages, from this computer
	./scripts/publish.sh

check: web/node_modules ## lint, types, unit tests and browser tests of the page
	$(NPM) run lint && $(NPM) run typecheck && $(NPM) test && $(NPM) run e2e

web/node_modules: web/package-lock.json
	$(NPM) ci
	@touch $@
