package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

type commandResult struct {
	output string
	err    error
}

type fakeCommandRunner struct {
	paths    map[string]bool
	results  map[string]commandResult
	calls    []string
	startErr error
}

func (runner *fakeCommandRunner) LookPath(name string) (string, error) {
	if runner.paths[name] {
		return "/mock/" + name, nil
	}
	return "", errors.New("not found")
}

func (runner *fakeCommandRunner) Run(_ context.Context, _ string, name string, args ...string) (string, error) {
	key := strings.Join(append([]string{name}, args...), " ")
	runner.calls = append(runner.calls, key)
	result, ok := runner.results[key]
	if !ok {
		return "", errors.New("command failed")
	}
	return result.output, result.err
}

func (runner *fakeCommandRunner) Start(_ string, name string, args ...string) error {
	runner.calls = append(runner.calls, strings.Join(append([]string{name}, args...), " "))
	return runner.startErr
}

func TestFindProjectRootWalksUpFromExecutable(t *testing.T) {
	root := t.TempDir()
	for _, file := range []string{
		"compose.yaml",
		".env.production.example",
		filepath.Join("apps", "api", "Dockerfile"),
		filepath.Join("apps", "web", "Dockerfile"),
	} {
		path := filepath.Join(root, file)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("test"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	executable := filepath.Join(root, "apps", "setup", "helpdesk-setup")
	if err := os.MkdirAll(filepath.Dir(executable), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(executable, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	got, err := findProjectRoot(executable)
	if err != nil {
		t.Fatal(err)
	}
	if got != root {
		t.Fatalf("findProjectRoot() = %q, want %q", got, root)
	}
}

func TestValidateStartRequest(t *testing.T) {
	tests := []struct {
		name    string
		request startRequest
		valid   bool
	}{
		{name: "local address", request: startRequest{Port: 8080, AppBaseURL: "http://localhost:8080"}, valid: true},
		{name: "organization domain", request: startRequest{Port: 8443, AppBaseURL: "https://helpdesk.example.org"}, valid: true},
		{name: "port out of range", request: startRequest{Port: 70000, AppBaseURL: "http://localhost:8080"}},
		{name: "unsupported scheme", request: startRequest{Port: 8080, AppBaseURL: "ftp://helpdesk.example.org"}},
		{name: "path not supported", request: startRequest{Port: 8080, AppBaseURL: "https://helpdesk.example.org/tickets"}},
		{name: "user information rejected", request: startRequest{Port: 8080, AppBaseURL: "https://name:secret@helpdesk.example.org"}},
	}
	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := validateStartRequest(testCase.request)
			if testCase.valid && err != nil {
				t.Fatalf("validateStartRequest() error = %v", err)
			}
			if !testCase.valid && err == nil {
				t.Fatal("validateStartRequest() accepted invalid configuration")
			}
		})
	}
}

func TestPrepareEnvironmentCreatesPrivateSecretsAndKeepsThemStable(t *testing.T) {
	root := t.TempDir()
	template := strings.Join([]string{
		"POSTGRES_PASSWORD=replace-with-a-random-64-character-hex-secret",
		"SETUP_TOKEN=replace-with-a-different-random-64-character-hex-secret",
		"HELPDESK_BIND_ADDRESS=0.0.0.0",
		"HELPDESK_PORT=8080",
		"APP_BASE_URL=http://localhost:8080",
		"MFA_ISSUER=HelpDesk",
		"",
	}, "\n")
	if err := os.WriteFile(filepath.Join(root, ".env.production.example"), []byte(template), 0o600); err != nil {
		t.Fatal(err)
	}
	request := startRequest{Port: 8443, AppBaseURL: "https://helpdesk.example.org"}
	setupToken, err := prepareEnvironment(root, request)
	if err != nil {
		t.Fatal(err)
	}
	if len(setupToken) != 64 {
		t.Fatalf("generated setup token has length %d, want 64", len(setupToken))
	}
	path := filepath.Join(root, ".env")
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	values := parseEnv(string(content))
	if len(values["POSTGRES_PASSWORD"]) != 64 || values["POSTGRES_PASSWORD"] == "replace-with-a-random-64-character-hex-secret" {
		t.Fatal("database password was not replaced with a random 64-character secret")
	}
	if values["SETUP_TOKEN"] != setupToken || values["HELPDESK_PORT"] != "8443" || values["APP_BASE_URL"] != request.AppBaseURL {
		t.Fatalf("unexpected generated environment values: %#v", values)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("environment file mode = %o, want 600", info.Mode().Perm())
		}
	}

	setupToken, err = prepareEnvironment(root, startRequest{Port: 9443, AppBaseURL: "https://helpdesk.example.org"})
	if err != nil {
		t.Fatal(err)
	}
	if setupToken != "" {
		t.Fatal("existing setup token should not be returned again")
	}
	content, err = os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	updated := parseEnv(string(content))
	if updated["POSTGRES_PASSWORD"] != values["POSTGRES_PASSWORD"] || updated["SETUP_TOKEN"] != values["SETUP_TOKEN"] {
		t.Fatal("existing server secrets changed during configuration update")
	}
	content, _ = setEnvValue(content, updated, "HELPDESK_BIND_ADDRESS", "127.0.0.1")
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
	_, err = prepareEnvironment(root, startRequest{Port: 9443, AppBaseURL: "https://helpdesk.example.org"})
	if err != nil {
		t.Fatal(err)
	}
	content, err = os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := parseEnv(string(content))["HELPDESK_BIND_ADDRESS"]; got != "127.0.0.1" {
		t.Fatalf("existing bind address changed to %q", got)
	}
	if updated["HELPDESK_PORT"] != "9443" {
		t.Fatalf("port = %q, want 9443", updated["HELPDESK_PORT"])
	}
}

func TestDetectRuntimeReportsComposeAndEngineState(t *testing.T) {
	runner := &fakeCommandRunner{
		paths: map[string]bool{"docker": true, "podman": true},
		results: map[string]commandResult{
			"docker compose version":                  {output: "Docker Compose v2"},
			"docker info --format {{.ServerVersion}}": {err: errors.New("daemon stopped")},
			"podman compose version":                  {output: "podman compose"},
			"podman info --format json":               {output: "{}"},
		},
	}
	status := detectRuntime(context.Background(), runner)
	if status.Name != "Podman" || !status.Ready() {
		t.Fatalf("detectRuntime() = %#v, want running Podman", status)
	}
}

func TestRuntimeOfferUsesOfficialDownloadOrEngineGuide(t *testing.T) {
	mac := getRuntimeOffer("darwin", "arm64", "")
	if !mac.CanDownload || mac.DownloadURL != "https://desktop.docker.com/mac/main/arm64/Docker.dmg" {
		t.Fatalf("unexpected macOS offer: %#v", mac)
	}
	if mac.LicenseURL != "https://docs.docker.com/subscription-billing/desktop-license/" ||
		!strings.Contains(mac.LicenseNotice, "fewer than 250 employees") ||
		!strings.Contains(mac.LicenseNotice, "less than US $10 million") ||
		!strings.Contains(mac.LicenseNotice, "government entities need a paid subscription") {
		t.Fatalf("Docker Desktop license guidance is incomplete: %#v", mac)
	}
	windowsARM := getRuntimeOffer("windows", "arm64", "")
	if !windowsARM.CanDownload || !windowsARM.IsPreview || windowsARM.LicenseURL != mac.LicenseURL {
		t.Fatalf("Windows ARM download should be marked early access: %#v", windowsARM)
	}
	if !strings.Contains(windowsARM.Note, "Per-user") || !strings.Contains(windowsARM.Note, "Windows Server") {
		t.Fatalf("Windows offer should explain the recommended install mode and unsupported server hosts: %#v", windowsARM)
	}
	linux := getRuntimeOffer("linux", "amd64", "ubuntu")
	if linux.CanDownload || linux.GuideURL != "https://docs.docker.com/engine/install/ubuntu/" || linux.LicenseURL != "" || linux.LicenseNotice != "" {
		t.Fatalf("unexpected Linux offer: %#v", linux)
	}
}

func TestLaunchRuntimeUsesPlatformAppropriateHandoff(t *testing.T) {
	tests := []struct {
		name           string
		goos           string
		windowsInstall string
		detected       composeRuntime
		runner         *fakeCommandRunner
		wantMessage    string
		wantCall       string
		wantOpenPrefix string
	}{
		{
			name:        "ready runtime is left alone",
			goos:        "darwin",
			detected:    composeRuntime{Name: "Docker", Installed: true, ComposeAvailable: true, EngineRunning: true, Message: "Docker and Compose are ready."},
			runner:      &fakeCommandRunner{},
			wantMessage: "Docker and Compose are ready.",
		},
		{
			name:        "macOS launches Docker Desktop",
			goos:        "darwin",
			detected:    composeRuntime{},
			runner:      &fakeCommandRunner{},
			wantMessage: "Opening Docker Desktop. Check again after its engine is ready.",
			wantCall:    "open -a Docker",
		},
		{
			name:           "macOS falls back to official installation guide",
			goos:           "darwin",
			detected:       composeRuntime{},
			runner:         &fakeCommandRunner{startErr: errors.New("Docker Desktop not installed")},
			wantMessage:    "Opened Docker installation steps.",
			wantCall:       "open -a Docker",
			wantOpenPrefix: "https://docs.docker.com/desktop/setup/install/mac-install/",
		},
		{
			name:           "Windows launches per-user Docker Desktop",
			goos:           "windows",
			windowsInstall: "user",
			detected:       composeRuntime{},
			runner:         &fakeCommandRunner{},
			wantMessage:    "Opening Docker Desktop. Check again after its engine is ready.",
		},
		{
			name:           "Windows launches system-wide Docker Desktop",
			goos:           "windows",
			windowsInstall: "machine",
			detected:       composeRuntime{},
			runner:         &fakeCommandRunner{},
			wantMessage:    "Opening Docker Desktop. Check again after its engine is ready.",
		},
		{
			name:           "Windows opens official guide when Docker Desktop is absent",
			goos:           "windows",
			detected:       composeRuntime{},
			runner:         &fakeCommandRunner{},
			wantMessage:    "Opened Docker installation steps.",
			wantOpenPrefix: "https://docs.docker.com/desktop/setup/install/windows-install/",
		},
		{
			name:           "Linux opens Engine guide when no runtime is installed",
			goos:           "linux",
			detected:       composeRuntime{},
			runner:         &fakeCommandRunner{},
			wantMessage:    "Opened the official Docker Engine instructions.",
			wantOpenPrefix: "https://docs.docker.com/engine/install/",
		},
		{
			name:     "Linux service failure opens Engine guide",
			goos:     "linux",
			detected: composeRuntime{Name: "Docker", Binary: "docker", Installed: true, ComposeAvailable: true},
			runner: &fakeCommandRunner{results: map[string]commandResult{
				"systemctl start docker": {output: "permission denied", err: errors.New("permission denied")},
			}},
			wantMessage:    "Starting Docker may require administrator permission. Opened the official Linux setup guide.",
			wantCall:       "systemctl start docker",
			wantOpenPrefix: "https://docs.docker.com/engine/install/",
		},
		{
			name:     "Podman starts its managed machine",
			goos:     "darwin",
			detected: composeRuntime{Name: "Podman", Binary: "podman", ComposeAvailable: true},
			runner: &fakeCommandRunner{results: map[string]commandResult{
				"podman machine start": {output: "podman machine started"},
			}},
			wantMessage: "podman machine started",
			wantCall:    "podman machine start",
		},
	}

	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			localAppData := t.TempDir()
			programFiles := t.TempDir()
			t.Setenv("LOCALAPPDATA", localAppData)
			t.Setenv("ProgramFiles", programFiles)
			wantCall := testCase.wantCall
			if testCase.windowsInstall != "" {
				windowsDockerPath := filepath.Join(localAppData, "Programs", "DockerDesktop", "Docker Desktop.exe")
				if testCase.windowsInstall == "machine" {
					windowsDockerPath = filepath.Join(programFiles, "Docker", "Docker", "Docker Desktop.exe")
				}
				if err := os.MkdirAll(filepath.Dir(windowsDockerPath), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(windowsDockerPath, nil, 0o600); err != nil {
					t.Fatal(err)
				}
				wantCall = windowsDockerPath
			}
			opened := ""
			message, err := launchRuntime(testCase.goos, testCase.detected, testCase.runner, func(address string) error {
				opened = address
				return nil
			})
			if err != nil {
				t.Fatalf("launchRuntime() error = %v", err)
			}
			if message != testCase.wantMessage {
				t.Fatalf("launchRuntime() message = %q, want %q", message, testCase.wantMessage)
			}
			if wantCall == "" && len(testCase.runner.calls) != 0 {
				t.Fatalf("unexpected command calls: %#v", testCase.runner.calls)
			}
			if wantCall != "" && (len(testCase.runner.calls) != 1 || testCase.runner.calls[0] != wantCall) {
				t.Fatalf("command calls = %#v, want [%q]", testCase.runner.calls, wantCall)
			}
			if testCase.wantOpenPrefix == "" && opened != "" {
				t.Fatalf("unexpected browser URL %q", opened)
			}
			if testCase.wantOpenPrefix != "" && !strings.HasPrefix(opened, testCase.wantOpenPrefix) {
				t.Fatalf("opened URL = %q, want prefix %q", opened, testCase.wantOpenPrefix)
			}
		})
	}
}

func TestDownloadInstallerOnlyAcceptsDockerHTTPSHost(t *testing.T) {
	offer := runtimeOffer{DownloadURL: "https://example.org/installer.exe", FileName: "Docker.exe"}
	_, err := downloadInstaller(context.Background(), &http.Client{}, offer, nil)
	if err == nil || !strings.Contains(err.Error(), "approved Docker URL") {
		t.Fatalf("downloadInstaller() error = %v, want URL allowlist rejection", err)
	}
}

func TestDownloadInstallerKeepsRedirectsOnApprovedDockerHost(t *testing.T) {
	tests := []struct {
		name             string
		redirect         string
		wantRequests     int
		wantDownloadFile bool
	}{
		{name: "same-host redirect is allowed", redirect: "https://desktop.docker.com/mac/main/arm64/latest.dmg", wantRequests: 2, wantDownloadFile: true},
		{name: "off-host redirect is rejected before request", redirect: "https://example.org/installer.dmg", wantRequests: 1},
	}
	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			home := t.TempDir()
			t.Setenv("HOME", home)
			t.Setenv("USERPROFILE", home)
			requests := 0
			client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
				requests++
				if requests == 1 {
					return &http.Response{
						StatusCode: http.StatusFound,
						Header:     http.Header{"Location": []string{testCase.redirect}},
						Body:       io.NopCloser(strings.NewReader("")),
						Request:    request,
					}, nil
				}
				return &http.Response{
					StatusCode:    http.StatusOK,
					Body:          io.NopCloser(strings.NewReader("mock installer")),
					Header:        make(http.Header),
					Request:       request,
					ContentLength: int64(len("mock installer")),
				}, nil
			})}
			offer := runtimeOffer{DownloadURL: "https://desktop.docker.com/mac/main/arm64/Docker.dmg", FileName: "Docker.dmg"}
			path, err := downloadInstaller(context.Background(), client, offer, nil)
			if requests != testCase.wantRequests {
				t.Fatalf("download requests = %d, want %d", requests, testCase.wantRequests)
			}
			if testCase.wantDownloadFile {
				if err != nil {
					t.Fatalf("downloadInstaller() error = %v", err)
				}
				if path != filepath.Join(home, "Downloads", "Docker.dmg") {
					t.Fatalf("download path = %q", path)
				}
			} else if err == nil || !strings.Contains(err.Error(), "approved download host") {
				t.Fatalf("downloadInstaller() error = %v, want redirect host rejection", err)
			}
		})
	}
}

func TestDownloadedInstallerVerificationUsesPlatformSecurityChecks(t *testing.T) {
	macRunner := &fakeCommandRunner{results: map[string]commandResult{
		"hdiutil verify /Downloads/Docker.dmg": {output: "verified"},
	}}
	if err := verifyDownloadedInstaller("darwin", "/Downloads/Docker.dmg", macRunner); err != nil {
		t.Fatal(err)
	}
	if len(macRunner.calls) != 1 || macRunner.calls[0] != "hdiutil verify /Downloads/Docker.dmg" {
		t.Fatalf("unexpected macOS verification commands: %#v", macRunner.calls)
	}

	windowsPath := `C:\Users\O'Neil\Downloads\Docker Desktop Installer.exe`
	wantWindowsCommand := `$signature = Get-AuthenticodeSignature -LiteralPath 'C:\Users\O''Neil\Downloads\Docker Desktop Installer.exe'; if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Docker') { exit 1 }`
	windowsArgs := []string{"powershell.exe", "-NoProfile", "-NonInteractive", "-Command", wantWindowsCommand}
	windowsRunner := &fakeCommandRunner{results: map[string]commandResult{
		strings.Join(windowsArgs, " "): {output: "verified"},
	}}
	if got := windowsSignatureCommand(windowsPath); got != wantWindowsCommand {
		t.Fatalf("Windows signature command = %q, want %q", got, wantWindowsCommand)
	}
	if err := verifyDownloadedInstaller("windows", windowsPath, windowsRunner); err != nil {
		t.Fatal(err)
	}
	if len(windowsRunner.calls) != 1 || windowsRunner.calls[0] != strings.Join(windowsArgs, " ") {
		t.Fatalf("unexpected Windows verification commands: %#v", windowsRunner.calls)
	}
}

func TestDownloadInstallerUsesDownloadsFolderAndReportsProgress(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	body := []byte("mock signed installer")
	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if request.URL.Host != "desktop.docker.com" || request.URL.Scheme != "https" {
			return nil, errors.New("unexpected download target")
		}
		return &http.Response{
			StatusCode:    http.StatusOK,
			Body:          io.NopCloser(strings.NewReader(string(body))),
			Header:        make(http.Header),
			Request:       request,
			ContentLength: int64(len(body)),
		}, nil
	})}
	offer := runtimeOffer{
		DownloadURL: "https://desktop.docker.com/mac/main/arm64/Docker.dmg",
		FileName:    "Docker.dmg",
	}
	var lastProgress int
	path, err := downloadInstaller(context.Background(), client, offer, func(progress int) { lastProgress = progress })
	if err != nil {
		t.Fatal(err)
	}
	if path != filepath.Join(home, "Downloads", "Docker.dmg") {
		t.Fatalf("download path = %q", path)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(body) {
		t.Fatalf("download content = %q, want %q", got, body)
	}
	if lastProgress != 100 {
		t.Fatalf("download progress = %d, want 100", lastProgress)
	}
}

func TestDownloadAndOpenVerifiesBeforeOpeningPlatformInstaller(t *testing.T) {
	tests := []struct {
		name        string
		goos        string
		goarch      string
		verifyFails bool
		wantPhase   string
	}{
		{name: "verified macOS image opens", goos: "darwin", goarch: "arm64", wantPhase: "installer_opened"},
		{name: "verified Windows installer opens", goos: "windows", goarch: "amd64", wantPhase: "installer_opened"},
		{name: "unverified image is not opened", goos: "darwin", goarch: "arm64", verifyFails: true, wantPhase: "installer_downloaded"},
	}
	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			home := t.TempDir()
			t.Setenv("HOME", home)
			t.Setenv("USERPROFILE", home)
			offer := getRuntimeOffer(testCase.goos, testCase.goarch, "")
			client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
				if request.URL.Scheme != "https" || request.URL.Host != "desktop.docker.com" {
					return nil, fmt.Errorf("unexpected installer address %s", request.URL)
				}
				const content = "mock installer bytes"
				return &http.Response{
					StatusCode:    http.StatusOK,
					Body:          io.NopCloser(strings.NewReader(content)),
					Header:        make(http.Header),
					Request:       request,
					ContentLength: int64(len(content)),
				}, nil
			})}
			path := filepath.Join(home, "Downloads", offer.FileName)
			verifyCall := "hdiutil verify " + path
			openCall := "open " + path
			if testCase.goos == "windows" {
				verifyCall = strings.Join([]string{"powershell.exe", "-NoProfile", "-NonInteractive", "-Command", windowsSignatureCommand(path)}, " ")
				openCall = path
			}
			verifyResult := commandResult{output: "verified"}
			if testCase.verifyFails {
				verifyResult = commandResult{err: errors.New("signature or checksum invalid")}
			}
			runner := &fakeCommandRunner{results: map[string]commandResult{verifyCall: verifyResult}}
			server := newSetupServer(t.TempDir(), "token", runner, testCase.goos, testCase.goarch, "")
			server.downloadClient = client
			server.downloadAndOpen(offer)

			server.mu.RLock()
			state := server.state
			server.mu.RUnlock()
			if state.Phase != testCase.wantPhase {
				t.Fatalf("download state phase = %q, want %q (%s)", state.Phase, testCase.wantPhase, state.Message)
			}
			if testCase.verifyFails {
				if !strings.Contains(state.Message, "so it was not opened") || len(runner.calls) != 1 {
					t.Fatalf("failed verification state/calls = %#v / %#v", state, runner.calls)
				}
				return
			}
			if len(runner.calls) != 2 || runner.calls[0] != verifyCall || runner.calls[1] != openCall {
				t.Fatalf("installer commands = %#v, want verify then open", runner.calls)
			}
		})
	}
}

func TestLocalControlRequestsRequireOriginAndToken(t *testing.T) {
	server := newSetupServer(t.TempDir(), "secret-token", &fakeCommandRunner{}, "darwin", "arm64", "")
	handler := server.Handler(webAssets)
	request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:41000/api/start", strings.NewReader("{}"))
	request.Host = "127.0.0.1:41000"
	request.Header.Set("Origin", "http://attacker.example")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Setup-Token", "secret-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("cross-origin request status = %d, want 403", response.Code)
	}

	request = httptest.NewRequest(http.MethodPost, "http://127.0.0.1:41000/api/start", strings.NewReader("{}"))
	request.Host = "127.0.0.1:41000"
	request.Header.Set("Origin", "http://127.0.0.1:41000")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Setup-Token", "wrong-token")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("bad session token status = %d, want 403", response.Code)
	}
}

func TestBackupRequiresLocalAuthorizationAndRestoreConfirmation(t *testing.T) {
	server := newSetupServer(t.TempDir(), "secret-token", &fakeCommandRunner{paths: map[string]bool{"node": true}}, "darwin", "arm64", "")
	handler := server.Handler(webAssets)
	check := func(origin, token, body string) int {
		request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:41000/api/backup", strings.NewReader(body))
		request.Host = "127.0.0.1:41000"
		request.Header.Set("Origin", origin)
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-Setup-Token", token)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		return response.Code
	}
	if got := check("http://attacker.example", "secret-token", `{"action":"create"}`); got != http.StatusForbidden {
		t.Fatalf("cross-origin backup = %d", got)
	}
	if got := check("http://127.0.0.1:41000", "wrong-token", `{"action":"create"}`); got != http.StatusForbidden {
		t.Fatalf("bad token = %d", got)
	}
	if got := check("http://127.0.0.1:41000", "secret-token", `{"action":"restore","folder":"backups/test"}`); got != http.StatusBadRequest {
		t.Fatalf("unconfirmed restore = %d", got)
	}
	if got := check("http://127.0.0.1:41000", "secret-token", `{"action":"verify","folder":""}`); got != http.StatusBadRequest {
		t.Fatalf("missing folder = %d", got)
	}
	server.state.Phase = "maintenance"
	if got := check("http://127.0.0.1:41000", "secret-token", `{"action":"create"}`); got != http.StatusConflict {
		t.Fatalf("concurrent maintenance = %d", got)
	}
}

func TestStatusClearsRuntimeStartingWhenReady(t *testing.T) {
	runner := &fakeCommandRunner{paths: map[string]bool{"docker": true}, results: map[string]commandResult{
		"docker compose version":                  {output: "Docker Compose"},
		"docker info --format {{.ServerVersion}}": {output: "1.0"},
	}}
	server := newSetupServer(t.TempDir(), "secret-token", runner, "darwin", "arm64", "")
	server.state.Phase = "starting_runtime"
	request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:41000/api/status", nil)
	response := httptest.NewRecorder()
	server.handleStatus(response, request)
	if server.state.Phase != "idle" {
		t.Fatalf("ready runtime left setup in %q", server.state.Phase)
	}
}

type backupRecordingRunner struct{ calls chan []string }

func (*backupRecordingRunner) LookPath(string) (string, error) { return "/mock/node", nil }
func (runner *backupRecordingRunner) Run(_ context.Context, _ string, name string, args ...string) (string, error) {
	runner.calls <- append([]string{name}, args...)
	return "Backup restored", nil
}
func (*backupRecordingRunner) Start(string, string, ...string) error { return nil }

func TestConfirmedRestorePassesFolderAsSingleArgument(t *testing.T) {
	runner := &backupRecordingRunner{calls: make(chan []string, 1)}
	server := newSetupServer(t.TempDir(), "secret-token", runner, "darwin", "arm64", "")
	request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:41000/api/backup", strings.NewReader(`{"action":"restore","folder":"backups/April archive","confirm":true}`))
	request.Host = "127.0.0.1:41000"
	request.Header.Set("Origin", "http://127.0.0.1:41000")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Setup-Token", "secret-token")
	response := httptest.NewRecorder()
	server.Handler(webAssets).ServeHTTP(response, request)
	if response.Code != http.StatusAccepted {
		t.Fatalf("restore status = %d", response.Code)
	}
	select {
	case args := <-runner.calls:
		want := []string{"node", filepath.Join("scripts", "backup.mjs"), "restore", "backups/April archive", "--replace-current-data"}
		if !reflect.DeepEqual(args, want) {
			t.Fatalf("restore arguments = %#v, want %#v", args, want)
		}
	case <-time.After(time.Second):
		t.Fatal("restore command was not invoked")
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (function roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return function(request)
}

func TestMailboxSetupStoresSecretsWithoutPlaintext(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, ".env"), []byte("APP_BASE_URL=http://localhost:8080\n"), 0o600); err != nil { t.Fatal(err) }
	request := mailboxRequest{Provider:"gmail", Port:993, Username:"support@example.test", Password:"mail-secret-test"}
	if err := saveMailboxEnvironment(root, request); err != nil { t.Fatal(err) }
	content, err := os.ReadFile(filepath.Join(root, ".env"))
	if err != nil { t.Fatal(err) }
	if strings.Contains(string(content),request.Password) { t.Fatal("mailbox password was stored in plaintext") }
	if !strings.Contains(string(content),"INBOUND_IMAP_PASSWORD_BASE64=") { t.Fatal("encoded password is missing") }
	if err := saveMailboxEnvironment(root,mailboxRequest{Provider:"imap",Host:"bad\nhost",Port:993,Username:"a",Password:"b"}); err == nil { t.Fatal("line breaks in host were accepted") }
}
