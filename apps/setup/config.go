package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type startRequest struct {
	Port       int    `json:"port"`
	AppBaseURL string `json:"appBaseUrl"`
}

type installConfig struct {
	Port       int    `json:"port"`
	AppBaseURL string `json:"appBaseUrl"`
	EnvExists  bool   `json:"envExists"`
}

func validateStartRequest(request startRequest) (startRequest, error) {
	if request.Port < 1 || request.Port > 65535 {
		return startRequest{}, errors.New("choose a port from 1 to 65535")
	}
	parsed, err := url.Parse(strings.TrimSpace(request.AppBaseURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" || (parsed.Path != "" && parsed.Path != "/") {
		return startRequest{}, errors.New("enter an http or https address without a path, query, or login details")
	}
	request.AppBaseURL = strings.TrimRight(parsed.String(), "/")
	return request, nil
}

func loadInstallConfig(root string) installConfig {
	config := installConfig{Port: 8080, AppBaseURL: "http://localhost:8080"}
	content, err := os.ReadFile(filepath.Join(root, ".env"))
	if err != nil {
		return config
	}
	values := parseEnv(string(content))
	config.EnvExists = true
	if port, err := strconv.Atoi(values["HELPDESK_PORT"]); err == nil && port >= 1 && port <= 65535 {
		config.Port = port
	}
	if address := strings.TrimSpace(values["APP_BASE_URL"]); address != "" {
		config.AppBaseURL = address
	}
	return config
}

func prepareEnvironment(root string, request startRequest) (generatedSetupToken string, err error) {
	path := filepath.Join(root, ".env")
	content, err := os.ReadFile(path)
	created := errors.Is(err, os.ErrNotExist)
	if created {
		content, err = os.ReadFile(filepath.Join(root, ".env.production.example"))
		if err != nil {
			return "", fmt.Errorf("read production environment template: %w", err)
		}
	} else if err != nil {
		return "", fmt.Errorf("read existing environment file: %w", err)
	}

	values := parseEnv(string(content))
	if secretNeedsReplacement(values["POSTGRES_PASSWORD"]) {
		secret, secretErr := randomSecret(32)
		if secretErr != nil {
			return "", fmt.Errorf("generate database password: %w", secretErr)
		}
		content, values = setEnvValue(content, values, "POSTGRES_PASSWORD", secret)
	}
	if secretNeedsReplacement(values["SETUP_TOKEN"]) {
		secret, secretErr := randomSecret(32)
		if secretErr != nil {
			return "", fmt.Errorf("generate first-admin setup token: %w", secretErr)
		}
		content, values = setEnvValue(content, values, "SETUP_TOKEN", secret)
		generatedSetupToken = secret
	}
	content, values = setEnvDefault(content, values, "HELPDESK_BIND_ADDRESS", "0.0.0.0")
	content, values = setEnvValue(content, values, "HELPDESK_PORT", strconv.Itoa(request.Port))
	content, _ = setEnvValue(content, values, "APP_BASE_URL", request.AppBaseURL)

	if values["POSTGRES_PASSWORD"] == "" || values["SETUP_TOKEN"] == "" {
		return "", errors.New("the environment file is missing required database or setup secrets")
	}
	if err := writePrivateFile(path, content); err != nil {
		return "", fmt.Errorf("save environment file: %w", err)
	}
	return generatedSetupToken, nil
}

func secretNeedsReplacement(value string) bool {
	trimmed := strings.TrimSpace(value)
	return trimmed == "" || strings.HasPrefix(trimmed, "replace-with-")
}

func parseEnv(content string) map[string]string {
	values := make(map[string]string)
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, found := strings.Cut(line, "=")
		if found {
			values[strings.TrimSpace(key)] = strings.TrimSpace(value)
		}
	}
	return values
}

func setEnvValue(content []byte, values map[string]string, key, value string) ([]byte, map[string]string) {
	lines := strings.Split(string(content), "\n")
	updated := false
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "#") {
			continue
		}
		currentKey, _, found := strings.Cut(trimmed, "=")
		if found && strings.TrimSpace(currentKey) == key {
			lines[i] = key + "=" + value
			updated = true
			break
		}
	}
	if !updated {
		lines = append(lines, key+"="+value)
	}
	values[key] = value
	return []byte(strings.Join(lines, "\n")), values
}

func setEnvDefault(content []byte, values map[string]string, key, value string) ([]byte, map[string]string) {
	if strings.TrimSpace(values[key]) != "" {
		return content, values
	}
	return setEnvValue(content, values, key, value)
}

func writePrivateFile(path string, content []byte) error {
	directory := filepath.Dir(path)
	temporary, err := os.CreateTemp(directory, ".helpdesk-env-*")
	if err != nil {
		return err
	}
	temporaryPath := temporary.Name()
	defer os.Remove(temporaryPath)
	if err := temporary.Chmod(0o600); err != nil {
		_ = temporary.Close()
		return err
	}
	if _, err := temporary.Write(content); err != nil {
		_ = temporary.Close()
		return err
	}
	if err := temporary.Sync(); err != nil {
		_ = temporary.Close()
		return err
	}
	if err := temporary.Close(); err != nil {
		return err
	}
	if err := os.Rename(temporaryPath, path); err != nil {
		return err
	}
	return nil
}

func randomSecret(byteCount int) (string, error) {
	secret := make([]byte, byteCount)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	return hex.EncodeToString(secret), nil
}
