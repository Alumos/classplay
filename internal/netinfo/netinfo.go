package netinfo

import (
	"fmt"
	"net"
	"sort"
	"strings"
)

// LANAddress represents a candidate LAN IPv4 address for students to open.
type LANAddress struct {
	Interface string `json:"interface"`
	IP        string `json:"ip"`
	URL       string `json:"url"`
	Preferred bool   `json:"preferred"`
}

// DetectLANAddresses discovers non-loopback private IPv4 addresses sorted by LAN likelihood.
func DetectLANAddresses(port int) []LANAddress {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}

	var results []LANAddress
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			ip := ipNet.IP.To4()
			if ip == nil || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
				continue
			}
			results = append(results, LANAddress{
				Interface: iface.Name,
				IP:        ip.String(),
				URL:       fmt.Sprintf("http://%s:%d", ip.String(), port),
			})
		}
	}

	sort.SliceStable(results, func(i, j int) bool {
		return scoreCandidate(results[i]) > scoreCandidate(results[j])
	})
	if len(results) > 0 {
		results[0].Preferred = true
	}
	return results
}

func scoreCandidate(a LANAddress) int {
	score := 0
	name := strings.ToLower(a.Interface)

	// Prefer classic LAN subnets (192.168.x.x > 10.x.x.x > 172.16-31.x.x).
	if strings.HasPrefix(a.IP, "192.168.") {
		score += 40
	} else if strings.HasPrefix(a.IP, "10.") {
		score += 30
	} else if strings.HasPrefix(a.IP, "172.") {
		score += 20
	}

	// Demote common virtual adapters (Docker, WSL, VMware, VirtualBox, Hyper-V, VPN).
	virtualHints := []string{"docker", "veth", "wsl", "vmware", "vmnet", "vbox", "hyper-v", "virtual", "utun", "tun", "tap", "tailscale", "zerotier"}
	for _, hint := range virtualHints {
		if strings.Contains(name, hint) {
			score -= 50
			break
		}
	}

	// Boost typical physical ethernet/wifi names.
	physicalHints := []string{"eth", "en", "wlan", "wi-fi", "wifi", "以太网", "本地连接"}
	for _, hint := range physicalHints {
		if strings.Contains(name, hint) {
			score += 10
			break
		}
	}
	return score
}
