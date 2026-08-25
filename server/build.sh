#!/bin/bash
rm -rf build/

echo "Building Windows amd64..."
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -ldflags="-s -w" -o build/db_syncer-x86_64-pc-windows-msvc.exe main.go

echo "Building Linux amd64..."
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o build/db_syncer-x86_64-unknown-linux-gnu main.go

echo "Building macOS Universal Binary..."
CGO_ENABLED=0 GOOS=darwin GOARCH=amd64 go build -ldflags="-s -w" -o /tmp/db_syncer_intel main.go
CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -ldflags="-s -w" -o /tmp/db_syncer_silicon main.go
lipo -create -output build/db_syncer-x86_64-apple-darwin /tmp/db_syncer_intel /tmp/db_syncer_silicon
rm /tmp/db_syncer_intel /tmp/db_syncer_silicon

echo "Build complete!"

