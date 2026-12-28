# Stage 1: Build Chrome 109 compatible React + shadcn/ui frontend
FROM node:22-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci || npm install
COPY web/ ./
RUN npm run build

# Stage 2: Build pure-Go single binary (supports linux/amd64 or windows/amd64 via build args)
FROM golang:1.26-alpine AS go-builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
ARG VERSION=dev
WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download
COPY . .
RUN rm -rf webembed/dist && mkdir -p webembed/dist
COPY --from=web-builder /src/web/dist ./webembed/dist
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w -X classplay/internal/config.Version=${VERSION}" \
    -o /out/classplay ./cmd/classplay

# Stage 3: Minimal runtime image for containerized LAN hosting
FROM alpine:3.21 AS runtime
WORKDIR /app
RUN addgroup -S classplay && adduser -S classplay -G classplay \
    && mkdir -p /app/data && chown -R classplay:classplay /app
COPY --from=go-builder /out/classplay /app/classplay
USER classplay
ENV CLASSPLAY_DATA_DIR=/app/data
ENV CLASSPLAY_PORT=8080
EXPOSE 8080
VOLUME ["/app/data"]
ENTRYPOINT ["/app/classplay"]
