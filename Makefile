APP_NAME := classplay
VERSION  ?= dev
LDFLAGS  := -s -w -X classplay/internal/config.Version=$(VERSION)

.PHONY: all web-install web-build embed-web build build-win test lint clean docker-build docker-up docker-down

all: build

web-install:
	cd web && npm install

web-build:
	cd web && npm run build

embed-web: web-build
	rm -rf webembed/dist
	mkdir -p webembed/dist
	cp -R web/dist/. webembed/dist/

build: embed-web
	mkdir -p bin
	CGO_ENABLED=0 go build -trimpath -ldflags="$(LDFLAGS)" -o bin/$(APP_NAME) ./cmd/classplay

build-win: embed-web
	mkdir -p bin
	CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o bin/$(APP_NAME)-windows-amd64.exe ./cmd/classplay

test:
	go test -race ./...
	cd web && npm run typecheck

docker-build:
	docker build -t classplay:local .

docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

clean:
	rm -rf bin web/dist
	find webembed/dist -mindepth 1 ! -name 'index.html' -delete
