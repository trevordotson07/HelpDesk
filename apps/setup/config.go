package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type mailboxRequest struct {
	Provider string `json:"provider"`
	Host string `json:"host"`
	Port int `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
	TenantID string `json:"tenantId"`
	ClientID string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
	Mailbox string `json:"mailbox"`
}

func saveMailboxEnvironment(root string, request mailboxRequest) error {
	if request.Provider != "" && request.Provider != "gmail" && request.Provider != "imap" && request.Provider != "microsoft_graph" { return errors.New("choose a supported mailbox provider") }
	if request.Provider == "gmail" || request.Provider == "imap" {
		if request.Provider == "imap" && (strings.TrimSpace(request.Host) == "" || strings.ContainsAny(request.Host, " /\\\r\n")) { return errors.New("enter a valid IMAP hostname") }
		if request.Port < 1 || request.Port > 65535 || strings.TrimSpace(request.Username) == "" || request.Password == "" { return errors.New("enter the IMAP port, username, and app password") }
	}
	if request.Provider == "microsoft_graph" {
		if strings.TrimSpace(request.TenantID) == "" || strings.TrimSpace(request.ClientID) == "" || request.ClientSecret == "" || !strings.Contains(request.Mailbox, "@") { return errors.New("enter the Microsoft tenant, app registration, client secret, and mailbox") }
	}
	for _, value := range []string{request.Host,request.Username,request.Password,request.TenantID,request.ClientID,request.ClientSecret,request.Mailbox} {
		if strings.ContainsAny(value,"\r\n") { return errors.New("mailbox settings cannot contain line breaks") }
	}
	path := filepath.Join(root, ".env")
	if request.Provider == "gmail" {
		request.Password = strings.ReplaceAll(request.Password, " ", "")
	}
	content, err := os.ReadFile(path)
	if err != nil { return fmt.Errorf("prepare HelpDesk before configuring incoming mail: %w", err) }
	values := parseEnv(string(content))
	updates := map[string]string{
		"INBOUND_MAIL_PROVIDER":request.Provider,
		"INBOUND_IMAP_HOST":strings.TrimSpace(request.Host),
		"INBOUND_IMAP_PORT":strconv.Itoa(request.Port),
		"INBOUND_IMAP_USERNAME":strings.TrimSpace(request.Username),
		"INBOUND_IMAP_PASSWORD":"",
		"INBOUND_IMAP_PASSWORD_BASE64":base64.StdEncoding.EncodeToString([]byte(request.Password)),
		"INBOUND_GRAPH_TENANT_ID":strings.TrimSpace(request.TenantID),
		"INBOUND_GRAPH_CLIENT_ID":strings.TrimSpace(request.ClientID),
		"INBOUND_GRAPH_CLIENT_SECRET":"",
		"INBOUND_GRAPH_CLIENT_SECRET_BASE64":base64.StdEncoding.EncodeToString([]byte(request.ClientSecret)),
		"INBOUND_GRAPH_MAILBOX":strings.TrimSpace(request.Mailbox),
	}
	for _, key := range []string{"INBOUND_MAIL_PROVIDER","INBOUND_IMAP_HOST","INBOUND_IMAP_PORT","INBOUND_IMAP_USERNAME","INBOUND_IMAP_PASSWORD","INBOUND_IMAP_PASSWORD_BASE64","INBOUND_GRAPH_TENANT_ID","INBOUND_GRAPH_CLIENT_ID","INBOUND_GRAPH_CLIENT_SECRET","INBOUND_GRAPH_CLIENT_SECRET_BASE64","INBOUND_GRAPH_MAILBOX"} {
		content,values = setEnvValue(content,values,key,updates[key])
	}
	return writePrivateFile(path,content)
}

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
