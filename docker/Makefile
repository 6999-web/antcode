.PHONY: offline-build course-build course-build-office offline-check-images offline-images offline-package offline-up offline-load-images node-check-images node-package node-offline-package offline-package-control offline-package-runtime offline-package-deps offline-package-office offline-package-k8s-bootstrap deps-pack-build deps-pack-build-docker

MAKEFILE_DIR := $(dir $(abspath $(lastword $(MAKEFILE_LIST))))
ROOT_DIR := $(abspath $(MAKEFILE_DIR)/..)
OFFLINE_DIR ?= $(ROOT_DIR)/dist/offline
OFFLINE_PACKAGE ?= $(ROOT_DIR)/dist/agentserver-offline.tar.gz
DOCKER_BUILD_NETWORK ?=
DOCKER_BUILD_PROXY ?=
DEPS_PACK_NODE_BASE_IMAGE ?= agentserver-agent-course-pk:latest
BASE_COURSE_AGENT_IMAGE ?= agentserver-agent-course:latest
COURSE_AGENT_IMAGE ?= agentserver-agent-course-pk:latest
OFFICE_COURSE_AGENT_IMAGE ?= agentserver-agent-course-pk-office:latest

DOCKER_NETWORK_ARGS :=
ifneq ($(strip $(DOCKER_BUILD_NETWORK)),)
DOCKER_NETWORK_ARGS := --network=$(DOCKER_BUILD_NETWORK)
endif

DOCKER_PROXY_ARGS :=
ifneq ($(strip $(DOCKER_BUILD_PROXY)),)
DOCKER_PROXY_ARGS := \
	--build-arg HTTP_PROXY=$(DOCKER_BUILD_PROXY) \
	--build-arg HTTPS_PROXY=$(DOCKER_BUILD_PROXY) \
	--build-arg http_proxy=$(DOCKER_BUILD_PROXY) \
	--build-arg https_proxy=$(DOCKER_BUILD_PROXY)
endif

OFFLINE_IMAGES := \
	antcode-server:latest \
	antcode-sandboxproxy:latest \
	antcode-llmproxy:latest \
	antcode-sandboxnode:latest \
	$(COURSE_AGENT_IMAGE) \
	docker.m.daocloud.io/library/postgres:16-alpine \
	docker.m.daocloud.io/library/caddy:2-alpine

CONTROL_PLANE_IMAGES := \
	antcode-server:latest \
	antcode-sandboxproxy:latest \
	antcode-llmproxy:latest \
	antcode-sandboxnode:latest \
	docker.m.daocloud.io/library/postgres:16-alpine \
	docker.m.daocloud.io/library/caddy:2-alpine

RUNTIME_IMAGES := \
	$(COURSE_AGENT_IMAGE)

NODE_IMAGES := \
	antcode-sandboxnode:latest \
	$(COURSE_AGENT_IMAGE)

NODE_PACKAGE ?= $(ROOT_DIR)/dist/agentserver-node-images.tar.gz
NODE_OFFLINE_DIR ?= $(ROOT_DIR)/dist/node-offline
NODE_OFFLINE_PACKAGE ?= $(ROOT_DIR)/dist/agentserver-node-offline.tar.gz
RELEASE_VERSION ?= $(shell git -C "$(ROOT_DIR)" rev-parse --short HEAD 2>/dev/null || date +%Y%m%d%H%M%S)
NODE_VERSIONED_OFFLINE_PACKAGE ?= $(ROOT_DIR)/dist/agentserver-node-offline-$(RELEASE_VERSION).tar.gz

offline-build:
	cd "$(ROOT_DIR)" && docker compose build server llmproxy sandboxproxy sandboxnode
	docker build $(DOCKER_NETWORK_ARGS) $(DOCKER_PROXY_ARGS) -f "$(ROOT_DIR)/course/Dockerfile.agent-course" -t "$(BASE_COURSE_AGENT_IMAGE)" "$(ROOT_DIR)"
	cd "$(ROOT_DIR)" && docker compose -f docker-compose.yml -f docker-compose.pk-runtime.yml --profile image-cache build agent-course-pk-image
	docker pull docker.m.daocloud.io/library/postgres:16-alpine
	docker pull docker.m.daocloud.io/library/caddy:2-alpine

course-build:
	docker build $(DOCKER_NETWORK_ARGS) $(DOCKER_PROXY_ARGS) -f "$(ROOT_DIR)/course/Dockerfile.agent-course" -t "$(BASE_COURSE_AGENT_IMAGE)" "$(ROOT_DIR)"
	cd "$(ROOT_DIR)" && docker compose -f docker-compose.yml -f docker-compose.pk-runtime.yml --profile image-cache build agent-course-pk-image

course-build-office: course-build
	cd "$(ROOT_DIR)" && docker compose -f docker-compose.yml -f docker-compose.pk-runtime.yml --profile image-cache build agent-course-pk-office-image

offline-check-images:
	@missing=0; \
	for image in $(OFFLINE_IMAGES); do \
		if docker image inspect "$$image" >/dev/null 2>&1; then \
			echo "OK $$image"; \
		else \
			echo "MISSING $$image" >&2; \
			missing=1; \
		fi; \
	done; \
	exit $$missing

offline-images: offline-check-images
	mkdir -p "$(OFFLINE_DIR)/images"
	docker save $(OFFLINE_IMAGES) | gzip > "$(OFFLINE_DIR)/images/agentserver-images.tar.gz"
	docker image inspect $(OFFLINE_IMAGES) --format '{{.RepoTags}} {{.Id}} {{.Created}} {{.Size}}' > "$(OFFLINE_DIR)/images/agentserver-images.manifest.txt"
	cd "$(OFFLINE_DIR)/images" && sha256sum agentserver-images.tar.gz > SHA256SUMS

offline-package: offline-images
	rm -rf "$(OFFLINE_DIR)/app"
	mkdir -p "$(OFFLINE_DIR)/app"
	cp "$(MAKEFILE_DIR)/docker-compose.offline.yml" "$(OFFLINE_DIR)/app/docker-compose.yml"
	cp "$(MAKEFILE_DIR)/.env.offline.example" "$(OFFLINE_DIR)/app/.env.example"
	cp "$(ROOT_DIR)/Caddyfile" "$(ROOT_DIR)/README.md" "$(OFFLINE_DIR)/app/"
	cp "$(ROOT_DIR)"/README_*.md "$(OFFLINE_DIR)/app/" 2>/dev/null || true
	cp -R "$(ROOT_DIR)/docs" "$(ROOT_DIR)/scripts" "$(ROOT_DIR)/manual-skills" "$(ROOT_DIR)/course" "$(OFFLINE_DIR)/app/"
	git -C "$(ROOT_DIR)" rev-parse HEAD > "$(OFFLINE_DIR)/VERSION"
	cd "$(OFFLINE_DIR)/.." && tar -czf "$(OFFLINE_PACKAGE)" "$$(basename "$(OFFLINE_DIR)")"
	@echo "Offline package: $(OFFLINE_PACKAGE)"

offline-package-control:
	rm -rf "$(ROOT_DIR)/dist/offline-control"
	mkdir -p "$(ROOT_DIR)/dist/offline-control/images" "$(ROOT_DIR)/dist/offline-control/app"
	docker save $(CONTROL_PLANE_IMAGES) | gzip > "$(ROOT_DIR)/dist/offline-control/images/control-plane-images.tar.gz"
	cp "$(MAKEFILE_DIR)/docker-compose.offline.yml" "$(ROOT_DIR)/dist/offline-control/app/docker-compose.yml"
	cp "$(MAKEFILE_DIR)/.env.offline.example" "$(ROOT_DIR)/dist/offline-control/app/.env.example"
	cp "$(ROOT_DIR)/Caddyfile" "$(ROOT_DIR)/README.md" "$(ROOT_DIR)/dist/offline-control/app/"
	cp "$(ROOT_DIR)"/README_*.md "$(ROOT_DIR)/dist/offline-control/app/" 2>/dev/null || true
	cp -R "$(ROOT_DIR)/docs" "$(ROOT_DIR)/scripts" "$(ROOT_DIR)/dist/offline-control/app/"
	cd "$(ROOT_DIR)/dist" && tar -czf antcode-control-plane-offline.tar.gz offline-control
	@echo "Control-plane package: $(ROOT_DIR)/dist/antcode-control-plane-offline.tar.gz"

offline-package-runtime:
	rm -rf "$(ROOT_DIR)/dist/offline-runtime"
	mkdir -p "$(ROOT_DIR)/dist/offline-runtime/images" "$(ROOT_DIR)/dist/offline-runtime/runtime"
	docker save $(RUNTIME_IMAGES) | gzip > "$(ROOT_DIR)/dist/offline-runtime/images/runtime-images.tar.gz"
	cp "$(ROOT_DIR)/course/README.md" "$(ROOT_DIR)/dist/offline-runtime/runtime/"
	cp "$(ROOT_DIR)/course/Dockerfile.agent-course" "$(ROOT_DIR)/course/Dockerfile.agent-course-pk" "$(ROOT_DIR)/dist/offline-runtime/runtime/"
	cd "$(ROOT_DIR)/dist" && tar -czf antcode-runtime-offline.tar.gz offline-runtime
	@echo "Runtime package: $(ROOT_DIR)/dist/antcode-runtime-offline.tar.gz"

deps-pack-build:
	rm -rf "$(ROOT_DIR)/dist/offline-deps"
	TARGET_ROOT="$(ROOT_DIR)/dist/offline-deps" "$(ROOT_DIR)/scripts/build-deps-pack.sh"

deps-pack-build-docker:
	rm -rf "$(ROOT_DIR)/dist/offline-deps"
	docker build $(DOCKER_NETWORK_ARGS) $(DOCKER_PROXY_ARGS) \
		--build-arg NODE_BASE_IMAGE="$(DEPS_PACK_NODE_BASE_IMAGE)" \
		-f "$(ROOT_DIR)/docker/Dockerfile.deps-pack-builder" \
		-t antcode-deps-pack-builder:latest "$(ROOT_DIR)"
	docker run --rm \
		--entrypoint bash \
		-u "$$(id -u):$$(id -g)" \
		-v "$(ROOT_DIR):/workspace" \
		-w /workspace \
		-e TARGET_ROOT=/workspace/dist/offline-deps \
		-e PYTHON_BIN=/usr/bin/python3 \
		-e NPM_CONFIG_CACHE=/tmp/antcode-deps-pack-npm-cache \
		-e npm_config_cache=/tmp/antcode-deps-pack-npm-cache \
		-e PIP_CACHE_DIR=/tmp/antcode-deps-pack-pip-cache \
		antcode-deps-pack-builder:latest \
		/workspace/scripts/build-deps-pack.sh

offline-package-deps: deps-pack-build
	cd "$(ROOT_DIR)/dist" && tar -czf antcode-deps-pack-offline.tar.gz offline-deps
	@echo "Deps package: $(ROOT_DIR)/dist/antcode-deps-pack-offline.tar.gz"

offline-package-office:
	rm -rf "$(ROOT_DIR)/dist/offline-office"
	mkdir -p "$(ROOT_DIR)/dist/offline-office/images" "$(ROOT_DIR)/dist/offline-office/packs/office/scripts" "$(ROOT_DIR)/dist/offline-office/manifests"
	docker image inspect "$(OFFICE_COURSE_AGENT_IMAGE)" >/dev/null 2>&1 || (echo "missing $(OFFICE_COURSE_AGENT_IMAGE); run 'make -f docker/Makefile course-build-office' first" >&2; exit 1)
	docker save "$(OFFICE_COURSE_AGENT_IMAGE)" | gzip > "$(ROOT_DIR)/dist/offline-office/images/office-runtime-images.tar.gz"
	docker image inspect "$(OFFICE_COURSE_AGENT_IMAGE)" --format '{{.RepoTags}} {{.Id}} {{.Created}} {{.Size}}' > "$(ROOT_DIR)/dist/offline-office/images/office-runtime-images.manifest.txt"
	cp "$(ROOT_DIR)/course/scripts/office-preview-server" "$(ROOT_DIR)/dist/offline-office/packs/office/scripts/"
	cp "$(ROOT_DIR)/course/manifests/office.json" "$(ROOT_DIR)/dist/offline-office/manifests/office.json"
	printf '%s\n' 'Load office-runtime-images.tar.gz and switch AGENT_IMAGE to agentserver-agent-course-pk-office:latest when a course requires Office preview.' > "$(ROOT_DIR)/dist/offline-office/packs/office/README.txt"
	cd "$(ROOT_DIR)/dist" && tar -czf antcode-office-tools-offline.tar.gz offline-office
	@echo "Office tools package: $(ROOT_DIR)/dist/antcode-office-tools-offline.tar.gz"

offline-package-k8s-bootstrap:
	rm -rf "$(ROOT_DIR)/dist/offline-k8s-bootstrap"
	mkdir -p "$(ROOT_DIR)/dist/offline-k8s-bootstrap/bootstrap"
	cp -R "$(ROOT_DIR)/deploy/helm" "$(ROOT_DIR)/dist/offline-k8s-bootstrap/bootstrap/"
	cp "$(ROOT_DIR)/README_内网服务器.md" "$(ROOT_DIR)/README_服务器.md" "$(ROOT_DIR)/dist/offline-k8s-bootstrap/bootstrap/" 2>/dev/null || true
	cp "$(ROOT_DIR)/scripts/load-offline-images.sh" "$(ROOT_DIR)/scripts/hydrate-deps-packs.sh" "$(ROOT_DIR)/scripts/verify-runtime-packs.sh" "$(ROOT_DIR)/dist/offline-k8s-bootstrap/bootstrap/"
	cd "$(ROOT_DIR)/dist" && tar -czf antcode-k8s-bootstrap-offline.tar.gz offline-k8s-bootstrap
	@echo "K8s bootstrap package: $(ROOT_DIR)/dist/antcode-k8s-bootstrap-offline.tar.gz"

offline-load-images:
	gunzip -c "$(OFFLINE_DIR)/images/agentserver-images.tar.gz" | docker load

offline-up:
	AGENTSERVER_APP_DIR="$(ROOT_DIR)" docker compose -f "$(MAKEFILE_DIR)/docker-compose.offline.yml" --env-file "$(ROOT_DIR)/.env" up -d

node-check-images:
	@missing=0; \
	for image in $(NODE_IMAGES); do \
		if docker image inspect "$$image" >/dev/null 2>&1; then \
			echo "OK $$image"; \
		else \
			echo "MISSING $$image" >&2; \
			missing=1; \
		fi; \
	done; \
	exit $$missing

node-package: node-check-images
	mkdir -p "$(ROOT_DIR)/dist"
	docker save $(NODE_IMAGES) | gzip > "$(NODE_PACKAGE)"
	docker image inspect $(NODE_IMAGES) --format '{{.RepoTags}} {{.Id}} {{.Created}} {{.Size}}' > "$(ROOT_DIR)/dist/agentserver-node-images.manifest.txt"
	cd "$(ROOT_DIR)/dist" && sha256sum "$$(basename "$(NODE_PACKAGE)")" > agentserver-node-images.SHA256SUMS
	@echo "Node image package: $(NODE_PACKAGE)"

node-offline-package: node-package offline-package-deps
	rm -rf "$(NODE_OFFLINE_DIR)"
	mkdir -p "$(NODE_OFFLINE_DIR)/images" "$(NODE_OFFLINE_DIR)/docs" "$(NODE_OFFLINE_DIR)/scripts" "$(NODE_OFFLINE_DIR)/packs"
	cp "$(NODE_PACKAGE)" "$(NODE_OFFLINE_DIR)/images/"
	cp "$(ROOT_DIR)/dist/agentserver-node-images.manifest.txt" "$(NODE_OFFLINE_DIR)/images/"
	cp "$(ROOT_DIR)/dist/agentserver-node-images.SHA256SUMS" "$(NODE_OFFLINE_DIR)/images/SHA256SUMS"
	cp "$(ROOT_DIR)/dist/antcode-deps-pack-offline.tar.gz" "$(NODE_OFFLINE_DIR)/packs/"
	cp "$(ROOT_DIR)/README_服务器.md" "$(ROOT_DIR)/README_内网服务器.md" "$(NODE_OFFLINE_DIR)/docs/"
	cp "$(ROOT_DIR)/scripts/deploy-sandboxnode.sh" "$(NODE_OFFLINE_DIR)/scripts/"
	cp "$(ROOT_DIR)/scripts/check-sandboxnode.sh" "$(NODE_OFFLINE_DIR)/scripts/"
	cp "$(ROOT_DIR)/scripts/update-sandboxnode.sh" "$(NODE_OFFLINE_DIR)/scripts/"
	cp "$(ROOT_DIR)/scripts/hydrate-deps-packs.sh" "$(ROOT_DIR)/scripts/verify-runtime-packs.sh" "$(NODE_OFFLINE_DIR)/scripts/"
	printf '%s\n' "$(RELEASE_VERSION)" > "$(NODE_OFFLINE_DIR)/VERSION"
	printf '{\n  "version": "%s",\n  "type": "node",\n  "deps_pack_archive": "packs/antcode-deps-pack-offline.tar.gz",\n  "images": [\n' "$(RELEASE_VERSION)" > "$(NODE_OFFLINE_DIR)/manifest.json"
	docker image inspect $(NODE_IMAGES) --format '    {"ref": "{{index .RepoTags 0}}", "id": "{{.Id}}", "created": "{{.Created}}", "size": {{.Size}}},' | sed '$$ s/,$$//' >> "$(NODE_OFFLINE_DIR)/manifest.json"
	printf '\n  ]\n}\n' >> "$(NODE_OFFLINE_DIR)/manifest.json"
	cd "$(NODE_OFFLINE_DIR)/.." && tar -czf "$(NODE_OFFLINE_PACKAGE)" "$$(basename "$(NODE_OFFLINE_DIR)")"
	cp "$(NODE_OFFLINE_PACKAGE)" "$(NODE_VERSIONED_OFFLINE_PACKAGE)"
	@echo "Node offline package: $(NODE_OFFLINE_PACKAGE)"
	@echo "Versioned node offline package: $(NODE_VERSIONED_OFFLINE_PACKAGE)"
