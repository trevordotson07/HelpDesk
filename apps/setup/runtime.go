package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

type commandRunner interface {
	LookPath(string) (string, error)
	Run(context.Context, string, string, ...string) (string, error)
	Start(string, string, ...string) error
}

type osCommandRunner struct{}

func (*osCommandRunner) LookPath(name string) (string, error) {
	return exec.LookPath(name)
}

func (*osCommandRunner) Run(ctx context.Context, directory, name string, args ...string) (string, error) {
	command := exec.CommandContext(ctx, name, args...)
	if directory != "" {
		command.Dir = directory
	}
	output, err := command.CombinedOutput()
	return strings.TrimSpace(string(output)), err
}

func (*osCommandRunner) Start(directory, name string, args ...string) error {
	command := exec.Command(name, args...)
	if directory != "" {
		command.Dir = directory
	}
	if err := command.Start(); err != nil {
		return err
	}
	go func() { _ = command.Wait() }()
	return nil
}

type composeRuntime struct {
	Name             string   `json:"name"`
	Binary           string   `json:"-"`
	Prefix           []string `json:"-"`
	Installed        bool     `json:"installed"`
	ComposeAvailable bool     `json:"composeAvailable"`
	EngineRunning    bool     `json:"engineRunning"`
	Message          string   `json:"message"`
}

func (runtime composeRuntime) Ready() bool {
	return runtime.Installed && runtime.ComposeAvailable && runtime.EngineRunning
}

type runtimeOffer struct {
	CanDownload   bool   `json:"canDownload"`
	DownloadURL   string `json:"-"`
	FileName      string `json:"-"`
	DownloadLabel string `json:"downloadLabel"`
	GuideURL      string `json:"guideUrl"`
	GuideLabel    string `json:"guideLabel"`
	IsPreview     bool   `json:"isPreview"`
	LicenseNotice string `json:"licenseNotice"`
	LicenseURL    string `json:"licenseUrl,omitempty"`
	Note          string `json:"note"`
}

func detectRuntime(ctx context.Context, runner commandRunner) composeRuntime {
	type candidate struct {
		name     string
		binary   string
		prefix   []string
		infoArgs []string
	}
	candidates := []candidate{
		{name: "Docker", binary: "docker", prefix: []string{"compose"}, infoArgs: []string{"info", "--format", "{{.ServerVersion}}"}},
		{name: "Podman", binary: "podman", prefix: []string{"compose"}, infoArgs: []string{"info", "--format", "json"}},
	}
	var fallback *composeRuntime
	for _, item := range candidates {
		if _, err := runner.LookPath(item.binary); err != nil {
			continue
		}
		status := composeRuntime{Name: item.name, Binary: item.binary, Prefix: item.prefix, Installed: true}
		versionArgs := append(append([]string{}, item.prefix...), "version")
		if _, err := runner.Run(ctx, "", item.binary, versionArgs...); err != nil {
			status.Message = item.name + " is installed, but its Compose command is missing or unavailable."
			if fallback == nil {
				fallback = &status
			}
			continue
		}
		status.ComposeAvailable = true
		if _, err := runner.Run(ctx, "", item.binary, item.infoArgs...); err == nil {
			status.EngineRunning = true
			status.Message = item.name + " and Compose are ready."
			return status
		}
		status.Message = item.name + " and Compose are installed, but the container engine is not running."
		if fallback == nil {
			fallback = &status
		}
	}
	if fallback != nil {
		return *fallback
	}
	return composeRuntime{Message: "No supported Docker Compose runtime was found."}
}

func getRuntimeOffer(goos, goarch, distro string) runtimeOffer {
	licenseNotice := "Docker Desktop is optional. Free commercial use is limited to businesses with fewer than 250 employees and less than US $10 million in annual revenue. Personal, education, and non-commercial open-source use is also free; government entities need a paid subscription."
	licenseURL := "https://docs.docker.com/subscription-billing/desktop-license/"
	switch goos {
	case "darwin":
		file := "Docker.dmg"
		archPath := map[string]string{"arm64": "arm64", "amd64": "amd64"}[goarch]
		if archPath == "" {
			break
		}
		return runtimeOffer{
			CanDownload:   true,
			DownloadURL:   "https://desktop.docker.com/mac/main/" + archPath + "/Docker.dmg",
			FileName:      file,
			DownloadLabel: "Download and open Docker Desktop",
			GuideURL:      "https://docs.docker.com/desktop/setup/install/mac-install/",
			GuideLabel:    "Installation steps and alternatives",
			LicenseNotice: licenseNotice,
			LicenseURL:    licenseURL,
			Note:          "After it opens, drag Docker to Applications, start it, and accept its terms. HelpDesk works with other compatible runtimes too.",
		}
	case "windows":
		archPath := map[string]string{"amd64": "amd64", "arm64": "arm64"}[goarch]
		if archPath == "" {
			break
		}
		return runtimeOffer{
			CanDownload:   true,
			DownloadURL:   "https://desktop.docker.com/win/main/" + archPath + "/Docker%20Desktop%20Installer.exe",
			FileName:      "Docker Desktop Installer.exe",
			DownloadLabel: "Download and open Docker Desktop",
			GuideURL:      "https://docs.docker.com/desktop/setup/install/windows-install/",
			GuideLabel:    "Installation steps and alternatives",
			IsPreview:     goarch == "arm64",
			LicenseNotice: licenseNotice,
			LicenseURL:    licenseURL,
			Note:          "The installer opens for you to review and complete. Per-user installation is recommended for most people and avoids administrator privileges. Docker Desktop is not supported on Windows Server; it can be skipped if you already have a compatible Linux-container runtime.",
		}
	case "linux":
		guide := map[string]string{
			"ubuntu":    "https://docs.docker.com/engine/install/ubuntu/",
			"debian":    "https://docs.docker.com/engine/install/debian/",
			"fedora":    "https://docs.docker.com/engine/install/fedora/",
			"rhel":      "https://docs.docker.com/engine/install/rhel/",
			"centos":    "https://docs.docker.com/engine/install/centos/",
			"rocky":     "https://docs.docker.com/engine/install/centos/",
			"almalinux": "https://docs.docker.com/engine/install/centos/",
		}[distro]
		if guide == "" {
			guide = "https://docs.docker.com/engine/install/"
		}
		return runtimeOffer{
			GuideURL:   guide,
			GuideLabel: "Install Docker Engine and Compose",
			Note:       "The setup app does not run privileged package commands. Follow the official steps for your Linux distribution, then check again.",
		}
	}
	return runtimeOffer{
		GuideURL:   "https://docs.docker.com/get-docker/",
		GuideLabel: "Open Docker installation options",
		Note:       fmt.Sprintf("Automatic downloads are not available for %s/%s. Install a compatible Docker Compose runtime, then check again.", goos, goarch),
	}
}

func detectLinuxDistro() string {
	if runtime.GOOS != "linux" {
		return ""
	}
	content, err := os.ReadFile("/etc/os-release")
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(content), "\n") {
		if strings.HasPrefix(line, "ID=") {
			return strings.Trim(strings.TrimPrefix(line, "ID="), "\"'")
		}
	}
	return ""
}

func launchRuntime(goos string, detected composeRuntime, runner commandRunner, open func(string) error) (string, error) {
	if detected.Ready() {
		return detected.Message, nil
	}
	if detected.Name == "Podman" && detected.ComposeAvailable {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		if output, err := runner.Run(ctx, "", detected.Binary, "machine", "start"); err == nil {
			return output, nil
		} else {
			return output, fmt.Errorf("start Podman machine: %w", err)
		}
	}
	switch goos {
	case "darwin":
		if err := runner.Start("", "open", "-a", "Docker"); err != nil {
			if openErr := open("https://docs.docker.com/desktop/setup/install/mac-install/"); openErr != nil {
				return "", fmt.Errorf("Docker Desktop could not be opened: %w", err)
			}
			return "Opened Docker installation steps.", nil
		}
		return "Opening Docker Desktop. Check again after its engine is ready.", nil
	case "windows":
		paths := []string{
			filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "DockerDesktop", "Docker Desktop.exe"),
			filepath.Join(os.Getenv("ProgramFiles"), "Docker", "Docker", "Docker Desktop.exe"),
		}
		for _, path := range paths {
			if path == "" {
				continue
			}
			if _, err := os.Stat(path); err == nil {
				if err := runner.Start("", path); err != nil {
					return "", fmt.Errorf("open Docker Desktop: %w", err)
				}
				return "Opening Docker Desktop. Check again after its engine is ready.", nil
			}
		}
		if err := open("https://docs.docker.com/desktop/setup/install/windows-install/"); err != nil {
			return "", fmt.Errorf("Docker Desktop is not installed and installation steps could not be opened: %w", err)
		}
		return "Opened Docker installation steps.", nil
	case "linux":
		if detected.Name == "Docker" {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			if output, err := runner.Run(ctx, "", "systemctl", "start", "docker"); err == nil {
				return output, nil
			} else {
				if openErr := open(getRuntimeOffer("linux", runtime.GOARCH, detectLinuxDistro()).GuideURL); openErr != nil {
					return "", fmt.Errorf("start Docker Engine: %w", err)
				}
				return "Starting Docker may require administrator permission. Opened the official Linux setup guide.", nil
			}
		}
		if err := open("https://docs.docker.com/engine/install/"); err != nil {
			return "", fmt.Errorf("open Docker Engine instructions: %w", err)
		}
		return "Opened the official Docker Engine instructions.", nil
	default:
		return "", fmt.Errorf("starting a container runtime is not supported on %s", goos)
	}
}

func openURL(address string) error {
	var name string
	var args []string
	switch runtime.GOOS {
	case "darwin":
		name, args = "open", []string{address}
	case "windows":
		name, args = "rundll32.exe", []string{"url.dll,FileProtocolHandler", address}
	case "linux":
		name, args = "xdg-open", []string{address}
	default:
		return fmt.Errorf("cannot open a browser on %s", runtime.GOOS)
	}
	command := exec.Command(name, args...)
	if err := command.Start(); err != nil {
		return err
	}
	go func() { _ = command.Wait() }()
	return nil
}
