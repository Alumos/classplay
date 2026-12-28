package config

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Version is injected at build time via -ldflags.
var Version = "dev"

// DefaultPauseMessage is displayed to students when the teacher pauses classroom activities.
const DefaultPauseMessage = "老师已暂时锁定课堂活动，请专心听讲或等待老师恢复！"

// AppConfig holds runtime and persisted configuration stored in <DataDir>/config.json.
type AppConfig struct {
	Host            string   `json:"host"`
	Port            int      `json:"port"`
	Title           string   `json:"title"`
	DataDir         string   `json:"-"`
	DisabledGames   []string `json:"disabledGames"`
	AllowSpectators bool     `json:"allowSpectators"`
	MaxRooms        int      `json:"maxRooms"`
	Paused          bool     `json:"paused"`
	PauseMessage    string   `json:"pauseMessage"`
	Announcement    string   `json:"announcement"`
}

func defaultConfig() AppConfig {
	return AppConfig{
		Host:            "0.0.0.0",
		Port:            8080,
		Title:           "ClassPlay · 课堂小游厅",
		DisabledGames:   []string{},
		AllowSpectators: true,
		MaxRooms:        120,
		Paused:          false,
		PauseMessage:    DefaultPauseMessage,
		Announcement:    "",
	}
}

// DefaultDataDir chooses a dedicated "data" root folder next to the executable
// (or ./data when invoked via `go run` from a temporary build cache).
func DefaultDataDir() string {
	if env := strings.TrimSpace(os.Getenv("CLASSPLAY_DATA_DIR")); env != "" {
		return env
	}
	exePath, err := os.Executable()
	if err == nil {
		exeDir := filepath.Dir(exePath)
		lower := strings.ToLower(exeDir)
		if !strings.Contains(lower, "go-build") && !strings.HasPrefix(lower, strings.ToLower(os.TempDir())) {
			return filepath.Join(exeDir, "data")
		}
	}
	wd, err := os.Getwd()
	if err != nil {
		return "data"
	}
	return filepath.Join(wd, "data")
}

// Load parses CLI flags, environment variables, and <DataDir>/config.json.
// All persistent files are strictly rooted inside DataDir.
func Load(args []string) (AppConfig, error) {
	cfg := defaultConfig()

	fs := flag.NewFlagSet("classplay", flag.ContinueOnError)
	flagHost := fs.String("host", "", "监听地址 (默认 0.0.0.0)")
	flagPort := fs.Int("port", 0, "监听端口 (默认 8080)")
	flagDataDir := fs.String("data-dir", "", "持久化数据根目录 (默认程序同级 data 目录)")
	flagTitle := fs.String("title", "", "活动大厅标题")

	if err := fs.Parse(args); err != nil {
		return cfg, err
	}

	dataDir := strings.TrimSpace(*flagDataDir)
	if dataDir == "" {
		dataDir = DefaultDataDir()
	}
	absDataDir, err := filepath.Abs(dataDir)
	if err != nil {
		return cfg, fmt.Errorf("resolve data dir: %w", err)
	}
	if err := os.MkdirAll(absDataDir, 0o755); err != nil {
		return cfg, fmt.Errorf("create data dir %q: %w", absDataDir, err)
	}
	cfg.DataDir = absDataDir

	cfgPath := filepath.Join(absDataDir, "config.json")
	if raw, err := os.ReadFile(cfgPath); err == nil {
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return cfg, fmt.Errorf("parse %s: %w", cfgPath, err)
		}
		cfg.DataDir = absDataDir
	} else if errors.Is(err, os.ErrNotExist) {
		if err := Save(cfg); err != nil {
			return cfg, fmt.Errorf("write default config %s: %w", cfgPath, err)
		}
	} else {
		return cfg, fmt.Errorf("read %s: %w", cfgPath, err)
	}

	if v := strings.TrimSpace(os.Getenv("CLASSPLAY_HOST")); v != "" {
		cfg.Host = v
	}
	if v := strings.TrimSpace(os.Getenv("CLASSPLAY_PORT")); v != "" {
		if p, err := strconv.Atoi(v); err == nil && p > 0 && p <= 65535 {
			cfg.Port = p
		}
	}
	if v := strings.TrimSpace(os.Getenv("CLASSPLAY_TITLE")); v != "" {
		cfg.Title = v
	}

	if *flagHost != "" {
		cfg.Host = *flagHost
	}
	if *flagPort > 0 && *flagPort <= 65535 {
		cfg.Port = *flagPort
	}
	if *flagTitle != "" {
		cfg.Title = *flagTitle
	}
	if cfg.Port <= 0 || cfg.Port > 65535 {
		cfg.Port = 8080
	}
	if cfg.Host == "" {
		cfg.Host = "0.0.0.0"
	}
	if cfg.Title == "" {
		cfg.Title = "ClassPlay · 课堂小游厅"
	}
	if cfg.MaxRooms <= 0 {
		cfg.MaxRooms = 120
	}
	if strings.TrimSpace(cfg.PauseMessage) == "" {
		cfg.PauseMessage = DefaultPauseMessage
	}
	if cfg.DisabledGames == nil {
		cfg.DisabledGames = []string{}
	}

	return cfg, nil
}

// Save atomically persists configuration inside <cfg.DataDir>/config.json.
func Save(cfg AppConfig) error {
	if cfg.DataDir == "" {
		return errors.New("data dir is empty")
	}
	if cfg.DisabledGames == nil {
		cfg.DisabledGames = []string{}
	}
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	b = append(b, '\n')
	path := filepath.Join(cfg.DataDir, "config.json")
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (c AppConfig) IsGameDisabled(gameID string) bool {
	for _, id := range c.DisabledGames {
		if id == gameID {
			return true
		}
	}
	return false
}
