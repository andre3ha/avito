# ==================== BUILDER ====================
FROM golang:1.22-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /ai-buddy .

# ==================== TEST ====================
FROM golang:1.22-alpine AS test
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
CMD ["sh", "-c", "go test ./... -v -count=1"]

# ==================== RUNTIME ====================
FROM alpine:3.19
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=builder /ai-buddy /app/ai-buddy
COPY avito_checklist.json avito_tracks.json /app/
COPY migrations /app/migrations
EXPOSE 8080
ENV PORT=8080
ENTRYPOINT ["/app/ai-buddy"]