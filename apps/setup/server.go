package main

import (
	"context"
	"crypto/subtle"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const maxInstallerSize int64 = 4 << 30

type setupState struct {
	Phase       string `json:"phase"`
	Message     string `json:"message"`
	Progress    int    `json:"progress"`
	Logs        string `json:"logs"`
	AppURL      string `json:"appUrl"`
	Port        int    `json:"port"`
	Environment bool   `json:"environmentReady"`
}

type setupServer struct {
	root           string
	csrfToken      string
	runner         commandRunner
	open           func(string) error
	downloadClient *http.Client
	goos           string
	goarch         string
	distro         string

	mu    sync.RWMutex
	state setupState
}

func newSetupServer(root, csrfToken string, runner commandRunner, goos, goarch, distro string) *setupServer {
	config := loadInstallConfig(root)
	return &setupServer{
		root:           root,
		csrfToken:      csrfToken,
		runner:         runner,
		open:           openURL,
		downloadClient: &http.Client{Timeout: 25 * time.Minute},
		goos:           goos,
		goarch:         goarch,
		distro:         distro,
		state: setupState{
			Phase:       "idle",
			Message:     "Your settings and ticket files stay on this server.",
			AppURL:      config.AppBaseURL,
			Port:        config.Port,
			Environment: config.EnvExists,
		},
	}
}

func (s *setupServer) Handler(assets embed.FS) http.Handler {
	mux := http.NewServeMux()
	web, err := fs.Sub(assets, "web")
	if err == nil {
		mux.Handle("GET /assets/", http.StripPrefix("/assets/", http.FileServer(http.FS(web))))
	}
	mux.HandleFunc("GET /", s.handleIndex)
	mux.HandleFunc("GET /api/status", s.handleStatus)
	mux.Handle("POST /api/runtime/download", s.requireLocalToken(http.HandlerFunc(s.handleRuntimeDownload)))
	mux.Handle("POST /api/runtime/launch", s.requireLocalToken(http.HandlerFunc(s.handleRuntimeLaunch)))
	mux.Handle("POST /api/start", s.requireLocalToken(http.HandlerFunc(s.handleStart)))
	mux.Handle("POST /api/stop", s.requireLocalToken(http.HandlerFunc(s.handleStop)))
	mux.Handle("POST /api/backup", s.requireLocalToken(http.HandlerFunc(s.handleBackup)))
	mux.Handle("POST /api/mailbox", s.requireLocalToken(http.HandlerFunc(s.handleMailbox)))
	return s.securityHeaders(mux)
}

func (s *setupServer) handleMailbox(w http.ResponseWriter, r *http.Request) {
	var request mailboxRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil { writeJSON(w,http.StatusBadRequest,map[string]string{"message":"Check the mailbox fields and try again."}); return }
	s.mu.RLock()
	busy := s.state.Phase == "building" || s.state.Phase == "checking" || s.state.Phase == "maintenance"
	s.mu.RUnlock()
	if busy { writeJSON(w,http.StatusConflict,map[string]string{"message":"Wait for the current setup action to finish."}); return }
	if err := saveMailboxEnvironment(s.root,request); err != nil { writeJSON(w,http.StatusBadRequest,map[string]string{"message":err.Error()}); return }
	writeJSON(w,http.StatusOK,map[string]string{"message":"Incoming mailbox settings saved. Use Start HelpDesk to apply them."})
}

func (s *setupServer) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHost(r.Host) {
			http.Error(w, "This setup page only accepts local connections.", http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Security-Policy", "default-src 'self'; font-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func (s *setupServer) requireLocalToken(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin, err := url.Parse(r.Header.Get("Origin"))
		if err != nil || origin.Scheme != "http" || origin.Host != r.Host || !isLoopbackHost(origin.Host) {
			http.Error(w, "The local request could not be verified.", http.StatusForbidden)
			return
		}
		token := r.Header.Get("X-Setup-Token")
		if len(token) != len(s.csrfToken) || subtle.ConstantTimeCompare([]byte(token), []byte(s.csrfToken)) != 1 {
			http.Error(w, "The local setup session expired. Reload this page and try again.", http.StatusForbidden)
			return
		}
		if r.Header.Get("Content-Type") != "application/json" {
			http.Error(w, "A JSON request is required.", http.StatusUnsupportedMediaType)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func isLoopbackHost(host string) bool {
	name, _, err := net.SplitHostPort(host)
	if err != nil {
		name = host
	}
	return name == "127.0.0.1" || name == "localhost"
}

func (s *setupServer) handleIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	templateFile, err := template.ParseFS(webAssets, "web/index.html")
	if err != nil {
		http.Error(w, "The setup page could not be loaded.", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if err := templateFile.Execute(w, struct{ Token string }{Token: s.csrfToken}); err != nil {
		return
	}
}

type statusResponse struct {
	Platform      string         `json:"platform"`
	Architecture  string         `json:"architecture"`
	Runtime       composeRuntime `json:"runtime"`
	Offer         runtimeOffer   `json:"runtimeOffer"`
	Config        installConfig  `json:"config"`
	State         setupState     `json:"state"`
	LicenseNotice string         `json:"licenseNotice"`
}

func (s *setupServer) handleStatus(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	runtimeStatus := detectRuntime(ctx, s.runner)
	offer := getRuntimeOffer(s.goos, s.goarch, s.distro)
	config := loadInstallConfig(s.root)
	s.mu.Lock()
	if s.state.Phase == "starting_runtime" && runtimeStatus.Ready() {
		s.state.Phase = "idle"
		s.state.Message = runtimeStatus.Message
	}
	s.state.AppURL = config.AppBaseURL
	s.state.Port = config.Port
	s.state.Environment = config.EnvExists
	state := s.state
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, statusResponse{
		Platform:      s.goos,
		Architecture:  s.goarch,
		Runtime:       runtimeStatus,
		Offer:         offer,
		Config:        config,
		State:         state,
		LicenseNotice: offer.LicenseNotice,
	})
}

func (s *setupServer) handleRuntimeDownload(w http.ResponseWriter, r *http.Request) {
	offer := getRuntimeOffer(s.goos, s.goarch, s.distro)
	if !offer.CanDownload {
		if offer.GuideURL == "" {
			writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"message": "No compatible automatic download is available for this platform."})
			return
		}
		if err := s.open(offer.GuideURL); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"message": "The official installation guide could not be opened. Use the installation link on this page."})
			return
		}
		s.setState("guide_opened", offer.Note, 0, "")
		writeJSON(w, http.StatusOK, map[string]string{"message": "Opened the official installation guide. Complete its steps, then check again."})
		return
	}
	s.mu.Lock()
	if s.state.Phase == "downloading" {
		s.mu.Unlock()
		writeJSON(w, http.StatusConflict, map[string]string{"message": "A runtime download is already in progress."})
		return
	}
	s.state = setupState{Phase: "downloading", Message: "Downloading the official Docker Desktop installer.", AppURL: s.state.AppURL, Port: s.state.Port, Environment: s.state.Environment}
	s.mu.Unlock()
	go s.downloadAndOpen(offer)
	writeJSON(w, http.StatusAccepted, map[string]string{"message": "Downloading and opening the official installer when it finishes."})
}

func (s *setupServer) downloadAndOpen(offer runtimeOffer) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	path, err := downloadInstaller(ctx, s.downloadClient, offer, func(progress int) {
		s.mu.Lock()
		s.state.Progress = progress
		s.state.Message = "Downloading the official Docker Desktop installer."
		s.mu.Unlock()
	})
	if err != nil {
		s.setState("error", err.Error(), 0, "")
		return
	}
	if err := verifyDownloadedInstaller(s.goos, path, s.runner); err != nil {
		s.setState("installer_downloaded", "The installer was downloaded but could not be verified, so it was not opened. Use the official installation guide instead.", 100, "")
		return
	}
	if s.goos == "darwin" {
		err = s.runner.Start("", "open", path)
	} else {
		err = s.runner.Start("", path)
	}
	if err != nil {
		s.setState("installer_downloaded", "The installer was downloaded but could not be opened automatically. Open it from your Downloads folder.", 100, "")
		return
	}
	s.setState("installer_opened", "The installer is open. Finish its steps and accept its terms, then return here and check again.", 100, "")
}

func downloadInstaller(ctx context.Context, client *http.Client, offer runtimeOffer, progress func(int)) (string, error) {
	parsed, err := url.Parse(offer.DownloadURL)
	if err != nil || !isApprovedDockerDownloadURL(parsed) || offer.FileName == "" {
		return "", errors.New("the installer download address is not an approved Docker URL")
	}
	if client == nil {
		client = &http.Client{}
	}
	clientCopy := *client
	previousRedirectPolicy := client.CheckRedirect
	clientCopy.CheckRedirect = func(request *http.Request, previous []*http.Request) error {
		if !isApprovedDockerDownloadURL(request.URL) {
			return errors.New("Docker installer redirects must stay on the approved download host")
		}
		if previousRedirectPolicy != nil {
			return previousRedirectPolicy(request, previous)
		}
		if len(previous) >= 10 {
			return errors.New("stopped after 10 redirects")
		}
		return nil
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return "", fmt.Errorf("prepare installer download: %w", err)
	}
	response, err := clientCopy.Do(request)
	if err != nil {
		return "", fmt.Errorf("download Docker Desktop: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return "", fmt.Errorf("Docker's download server returned HTTP %d", response.StatusCode)
	}
	if response.ContentLength > maxInstallerSize {
		return "", errors.New("the installer is larger than the allowed download limit")
	}

	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("locate Downloads folder: %w", err)
	}
	downloads := filepath.Join(home, "Downloads")
	if err := os.MkdirAll(downloads, 0o700); err != nil {
		return "", fmt.Errorf("create Downloads folder: %w", err)
	}
	destination := filepath.Join(downloads, offer.FileName)
	if _, err := os.Stat(destination); err == nil {
		extension := filepath.Ext(offer.FileName)
		stem := strings.TrimSuffix(offer.FileName, extension)
		destination = filepath.Join(downloads, fmt.Sprintf("%s-%d%s", stem, time.Now().Unix(), extension))
	}
	temporary, err := os.CreateTemp(downloads, ".helpdesk-installer-*")
	if err != nil {
		return "", fmt.Errorf("prepare installer file: %w", err)
	}
	temporaryPath := temporary.Name()
	defer os.Remove(temporaryPath)
	if err := temporary.Chmod(0o600); err != nil {
		_ = temporary.Close()
		return "", fmt.Errorf("protect installer file: %w", err)
	}
	reader := &downloadProgressReader{reader: io.LimitReader(response.Body, maxInstallerSize+1), total: response.ContentLength, update: progress}
	written, copyErr := io.Copy(temporary, reader)
	closeErr := temporary.Close()
	if copyErr != nil {
		return "", fmt.Errorf("save installer: %w", copyErr)
	}
	if closeErr != nil {
		return "", fmt.Errorf("finish saving installer: %w", closeErr)
	}
	if written > maxInstallerSize {
		return "", errors.New("the installer is larger than the allowed download limit")
	}
	if written == 0 {
		return "", errors.New("Docker's download server returned an empty installer")
	}
	if err := os.Rename(temporaryPath, destination); err != nil {
		return "", fmt.Errorf("move installer into Downloads: %w", err)
	}
	return destination, nil
}

func isApprovedDockerDownloadURL(address *url.URL) bool {
	return address != nil && address.Scheme == "https" && address.Host == "desktop.docker.com" && address.User == nil
}

func windowsSignatureCommand(path string) string {
	quotedPath := "'" + strings.ReplaceAll(path, "'", "''") + "'"
	return "$signature = Get-AuthenticodeSignature -LiteralPath " + quotedPath + "; if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Docker') { exit 1 }"
}

func verifyDownloadedInstaller(goos, path string, runner commandRunner) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	switch goos {
	case "windows":
		if _, err := runner.Run(ctx, "", "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", windowsSignatureCommand(path)); err != nil {
			return errors.New("Windows could not verify a valid Docker publisher signature")
		}
		return nil
	case "darwin":
		if _, err := runner.Run(ctx, "", "hdiutil", "verify", path); err != nil {
			return errors.New("macOS could not verify the Docker disk image checksum")
		}
		return nil
	default:
		return fmt.Errorf("automatic installer verification is not supported on %s", goos)
	}
}

type downloadProgressReader struct {
	reader io.Reader
	total  int64
	read   int64
	update func(int)
}

func (reader *downloadProgressReader) Read(buffer []byte) (int, error) {
	count, err := reader.reader.Read(buffer)
	reader.read += int64(count)
	if reader.update != nil && reader.total > 0 {
		percentage := int(reader.read * 100 / reader.total)
		if percentage > 100 {
			percentage = 100
		}
		reader.update(percentage)
	}
	return count, err
}

func (s *setupServer) handleRuntimeLaunch(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	current := detectRuntime(ctx, s.runner)
	message, err := launchRuntime(s.goos, current, s.runner, s.open)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": err.Error()})
		return
	}
	s.setState("starting_runtime", message, 0, "")
	writeJSON(w, http.StatusOK, map[string]string{"message": message})
}

func (s *setupServer) handleStart(w http.ResponseWriter, r *http.Request) {
	var request startRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": "Check the setup form and try again."})
		return
	}
	validated, err := validateStartRequest(request)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	current := detectRuntime(ctx, s.runner)
	cancel()
	if !current.Ready() {
		writeJSON(w, http.StatusConflict, map[string]string{"message": current.Message})
		return
	}

	s.mu.Lock()
	if s.state.Phase == "building" || s.state.Phase == "checking" || s.state.Phase == "stopping" || s.state.Phase == "maintenance" {
		s.mu.Unlock()
		writeJSON(w, http.StatusConflict, map[string]string{"message": "HelpDesk is already starting or stopping."})
		return
	}
	s.state.Phase = "building"
	s.state.Message = "Preparing the HelpDesk environment."
	s.mu.Unlock()

	setupToken, err := prepareEnvironment(s.root, validated)
	if err != nil {
		s.setState("error", "HelpDesk could not prepare its environment.", 0, "")
		writeJSON(w, http.StatusInternalServerError, map[string]string{"message": err.Error()})
		return
	}
	s.mu.Lock()
	s.state = setupState{Phase: "building", Message: "Preparing the containers. This may take a few minutes the first time.", AppURL: validated.AppBaseURL, Port: validated.Port, Environment: true}
	s.mu.Unlock()
	go s.runCompose(current, validated)
	response := map[string]any{"message": "HelpDesk is starting. You can leave this page open to follow progress."}
	if setupToken != "" {
		response["setupToken"] = setupToken
	}
	writeJSON(w, http.StatusAccepted, response)
}

func (s *setupServer) runCompose(current composeRuntime, config startRequest) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	args := append(append([]string{}, current.Prefix...), "up", "-d", "--build")
	output, err := s.runner.Run(ctx, s.root, current.Binary, args...)
	if err != nil {
		s.setState("error", "HelpDesk could not start. Check the container runtime and try again.", 0, output)
		return
	}
	s.setState("checking", "Containers started. Waiting for HelpDesk to become healthy.", 0, output)
	if err := waitForHealth(ctx, config.Port); err != nil {
		s.setState("error", "The containers started, but the web health check did not finish. Review the container logs and try again.", 0, output)
		return
	}
	s.setState("ready", "HelpDesk is ready on this server. The browser is opening it now.", 0, output)
	if err := s.open(config.AppBaseURL); err != nil {
		s.mu.Lock()
		s.state.Message = "HelpDesk is ready. Open " + config.AppBaseURL + " in your browser."
		s.mu.Unlock()
	}
}

func waitForHealth(ctx context.Context, port int) error {
	client := &http.Client{
		Timeout: 3 * time.Second,
		Transport: &http.Transport{
			Proxy: nil,
		},
	}
	url := fmt.Sprintf("http://127.0.0.1:%d/healthz", port)
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err == nil {
			response, requestErr := client.Do(request)
			if requestErr == nil {
				_ = response.Body.Close()
				if response.StatusCode >= 200 && response.StatusCode < 300 {
					return nil
				}
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}

func (s *setupServer) handleStop(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	current := detectRuntime(ctx, s.runner)
	cancel()
	if !current.Ready() {
		writeJSON(w, http.StatusConflict, map[string]string{"message": current.Message})
		return
	}
	s.mu.Lock()
	if s.state.Phase == "building" || s.state.Phase == "checking" || s.state.Phase == "stopping" || s.state.Phase == "maintenance" {
		s.mu.Unlock()
		writeJSON(w, http.StatusConflict, map[string]string{"message": "Wait for the current start or stop operation to finish."})
		return
	}
	s.state.Phase = "stopping"
	s.state.Message = "Stopping HelpDesk. Your data volumes will be kept."
	s.mu.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
		defer cancel()
		args := append(append([]string{}, current.Prefix...), "down")
		output, err := s.runner.Run(ctx, s.root, current.Binary, args...)
		if err != nil {
			s.setState("error", "HelpDesk could not be stopped. Your data volumes were not removed.", 0, output)
			return
		}
		s.setState("stopped", "HelpDesk is stopped. Your data volumes were kept.", 0, output)
	}()
	writeJSON(w, http.StatusAccepted, map[string]string{"message": "HelpDesk is stopping. Your data volumes will be kept."})
}

func (s *setupServer) handleBackup(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Action  string `json:"action"`
		Folder  string `json:"folder"`
		Confirm bool   `json:"confirm"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil || (request.Action != "create" && request.Action != "verify" && request.Action != "restore") || len(request.Folder) > 4096 || strings.ContainsRune(request.Folder, 0) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": "Check the backup action and folder."})
		return
	}
	request.Folder = strings.TrimSpace(request.Folder)
	if (request.Action == "verify" || request.Action == "restore") && request.Folder == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": "Enter the backup folder."})
		return
	}
	if request.Action == "restore" && !request.Confirm {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": "Confirm that the current data will be replaced."})
		return
	}
	if _, err := s.runner.LookPath("node"); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"message": "Node.js 24 is required for backup and restore. Install it on this server, then try again."})
		return
	}
	s.mu.Lock()
	if s.state.Phase == "building" || s.state.Phase == "checking" || s.state.Phase == "stopping" || s.state.Phase == "maintenance" {
		s.mu.Unlock()
		writeJSON(w, http.StatusConflict, map[string]string{"message": "Another setup or maintenance operation is in progress."})
		return
	}
	s.state.Phase = "maintenance"
	s.state.Message = "Running backup maintenance. Keep this setup app open."
	s.state.Logs = ""
	s.mu.Unlock()
	go func() {
		args := []string{filepath.Join("scripts", "backup.mjs"), request.Action}
		if request.Folder != "" {
			args = append(args, request.Folder)
		}
		if request.Action == "restore" {
			args = append(args, "--replace-current-data")
		}
		output, err := s.runner.Run(context.Background(), s.root, "node", args...)
		if err != nil {
			s.setState("error", "Backup maintenance failed. Review the output below before retrying.", 0, output)
			return
		}
		s.setState("maintenance_complete", "Backup maintenance completed. See the output for its folder or result.", 100, output)
	}()
	writeJSON(w, http.StatusAccepted, map[string]string{"message": "Backup maintenance started."})
}

func (s *setupServer) setState(phase, message string, progress int, logs string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Phase = phase
	s.state.Message = message
	s.state.Progress = progress
	s.state.Logs = tailText(logs, 3000)
}

func tailText(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return "…" + value[len(value)-limit:]
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
