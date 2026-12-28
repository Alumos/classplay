package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"classplay/internal/config"
	"classplay/internal/games"
	"classplay/internal/netinfo"
	"classplay/internal/platform"
	"classplay/internal/server"
	"classplay/internal/store"
	"classplay/webembed"
)

func main() {
	log.SetFlags(log.Ltime)

	cfg, err := config.Load(os.Args[1:])
	if err != nil {
		log.Fatalf("加载配置失败: %v", err)
	}

	st, err := store.Open(cfg.DataDir)
	if err != nil {
		log.Fatalf("初始化数据存储失败: %v", err)
	}
	defer func() {
		if err := st.Close(); err != nil {
			log.Printf("关闭数据库时出错: %v", err)
		}
	}()

	reg := platform.NewRegistry(cfg.DisabledGames)
	if err := games.RegisterAll(reg); err != nil {
		log.Fatalf("注册小游戏模块失败: %v", err)
	}

	hub := platform.NewHub()
	rooms := platform.NewRoomManager(reg, st, hub, cfg.MaxRooms, cfg.AllowSpectators)
	defer rooms.Close()

	staticFS, err := webembed.DistFS()
	if err != nil {
		log.Fatalf("加载内嵌前端资源失败: %v", err)
	}

	srv := server.New(cfg, st, reg, hub, rooms, staticFS)
	addr := fmt.Sprintf("%s:%d", cfg.Host, cfg.Port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("端口 %s 监听失败（可能已被占用，可用 --port 指定其他端口）: %v", addr, err)
	}

	httpServer := &http.Server{
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	printBanner(cfg, reg)

	errCh := make(chan error, 1)
	go func() {
		if err := httpServer.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)

	select {
	case err := <-errCh:
		log.Fatalf("服务异常退出: %v", err)
	case sig := <-sigCh:
		fmt.Printf("\n收到退出信号 (%v)，正在安全保存数据并关闭服务...\n", sig)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(ctx)
	}
}

func printBanner(cfg config.AppConfig, reg *platform.Registry) {
	lanAddrs := netinfo.DetectLANAddresses(cfg.Port)
	metaList := reg.ListMeta()
	names := make([]string, 0, len(metaList))
	for _, m := range metaList {
		names = append(names, m.Name)
	}

	line := strings.Repeat("=", 62)
	fmt.Println(line)
	fmt.Printf("  %s  (%s)\n", cfg.Title, config.Version)
	fmt.Println(line)
	fmt.Printf("  已加载小游戏 (%d): %s\n", len(names), strings.Join(names, " / "))
	fmt.Printf("  数据根目录      : %s\n", cfg.DataDir)
	fmt.Printf("  本机访问地址    : http://127.0.0.1:%d\n", cfg.Port)
	if len(lanAddrs) == 0 {
		fmt.Printf("  局域网分发地址  : 未检测到活跃内网网卡，请使用本机 IP:%d\n", cfg.Port)
	} else {
		for i, a := range lanAddrs {
			tag := "  "
			if i == 0 {
				tag = "★"
			}
			fmt.Printf("  学生内网地址 %s : %s  (%s)\n", tag, a.URL, a.Interface)
		}
	}
	fmt.Println(line)
	fmt.Println("  提示：学生端使用 Chrome 109+ 浏览器直接打开上方内网地址即可游玩。")
	fmt.Println("  教师控场后台：打开网页右上角「教师后台」（首次访问设置账号密码）。")
	fmt.Println("  若学生机无法访问，请在 Windows 防火墙弹窗中点击「允许专用/公用网络」。")
	fmt.Println("  按 Ctrl+C 可安全保存数据并关闭服务。")
	fmt.Println(line)
}
