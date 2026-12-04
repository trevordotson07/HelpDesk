package main

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
)

//go:embed web
var webAssets embed.FS

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	workingDirectory, err := os.Getwd()
	if err != nil {
		return fmt.Errorf("read working directory: %w", err)
	}
	executable, err := os.Executable()
	if err != nil {
		return fmt.Errorf("locate setup app: %w", err)
	}
	projectRoot, err := findProjectRoot(workingDirectory, executable)
	if err != nil {
		return err
	}

	csrfToken, err := randomSecret(32)
	if err != nil {
		return fmt.Errorf("create local session token: %w", err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("start local setup server: %w", err)
	}
	defer listener.Close()

	app := newSetupServer(projectRoot, csrfToken, &osCommandRunner{}, runtime.GOOS, runtime.GOARCH, detectLinuxDistro())
	server := &http.Server{
		Handler:           app.Handler(webAssets),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	serverURL := "http://" + listener.Addr().String()

	serveError := make(chan error, 1)
	go func() {
		serveError <- server.Serve(listener)
	}()

	fmt.Printf("HelpDesk setup is ready at %s\nClose this window to stop the setup app.\n", serverURL)
	if err := openURL(serverURL); err != nil {
		fmt.Printf("Open this address in your browser: %s\n", serverURL)
	}

	shutdown, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	select {
	case <-shutdown.Done():
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := server.Shutdown(ctx); err != nil {
			return fmt.Errorf("stop local setup server: %w", err)
		}
		return nil
	case err := <-serveError:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return fmt.Errorf("serve local setup page: %w", err)
	}
}

func findProjectRoot(startPaths ...string) (string, error) {
	for _, startPath := range startPaths {
		if startPath == "" {
			continue
		}
		absolute, err := filepath.Abs(startPath)
		if err != nil {
			continue
		}
		info, err := os.Stat(absolute)
		if err == nil && !info.IsDir() {
			absolute = filepath.Dir(absolute)
		}
		for current := absolute; ; current = filepath.Dir(current) {
			if isHelpDeskRoot(current) {
				return current, nil
			}
			parent := filepath.Dir(current)
			if parent == current {
				break
			}
		}
	}
	return "", errors.New("the setup app needs the HelpDesk install folder beside it; extract the complete HelpDesk package and run setup from that folder")
}

func isHelpDeskRoot(path string) bool {
	for _, required := range []string{
		"compose.yaml",
		".env.production.example",
		filepath.Join("apps", "api", "Dockerfile"),
		filepath.Join("apps", "web", "Dockerfile"),
	} {
		info, err := os.Stat(filepath.Join(path, required))
		if err != nil || info.IsDir() {
			return false
		}
	}
	return true
}
