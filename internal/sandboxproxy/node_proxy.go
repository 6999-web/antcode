package sandboxproxy

import (
	"fmt"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"github.com/agentserver/agentserver/internal/nodeclient"
	"github.com/agentserver/agentserver/internal/sbxstore"
)

const localSandboxNodeID = "local"

func isRemoteSandboxNode(sbx *sbxstore.Sandbox) bool {
	if sbx == nil || sbx.IsLocal {
		return false
	}
	nodeID := strings.TrimSpace(sbx.NodeID)
	return nodeID != "" && nodeID != localSandboxNodeID
}

func (s *Server) remoteSandboxNodeClient(sbx *sbxstore.Sandbox) (*nodeclient.Client, error) {
	if sbx == nil {
		return nil, fmt.Errorf("sandbox is nil")
	}
	node, err := s.DB.GetSandboxNode(sbx.NodeID)
	if err != nil {
		return nil, err
	}
	if node == nil {
		return nil, fmt.Errorf("sandbox node %s not found", sbx.NodeID)
	}
	return nodeclient.NewFromSandboxNode(node)
}

func (s *Server) newSandboxRuntimeProxy(sbx *sbxstore.Sandbox, port string) (*httputil.ReverseProxy, *url.URL, error) {
	if isRemoteSandboxNode(sbx) {
		client, err := s.remoteSandboxNodeClient(sbx)
		if err != nil {
			return nil, nil, err
		}
		target, err := url.Parse(client.BaseURL + "/v1/sandboxes/" + url.PathEscape(sbx.ID) + "/proxy/" + url.PathEscape(port))
		if err != nil {
			return nil, nil, err
		}
		proxy := httputil.NewSingleHostReverseProxy(target)
		originalDirector := proxy.Director
		proxy.Director = func(req *http.Request) {
			originalPath := req.URL.EscapedPath()
			originalRawQuery := req.URL.RawQuery
			originalDirector(req)
			if originalPath == "" {
				originalPath = "/"
			}
			req.URL.Path = strings.TrimRight(target.Path, "/") + originalPath
			req.URL.RawPath = ""
			req.URL.RawQuery = originalRawQuery
			req.Host = target.Host
			if client.Token != "" {
				req.Header.Set("X-Sandbox-Node-Token", client.Token)
			}
		}
		return proxy, target, nil
	}

	targetHost := sandboxInternalHost(sbx)
	if targetHost == "" {
		return nil, nil, fmt.Errorf("sandbox runtime host is empty")
	}
	target := &url.URL{
		Scheme: "http",
		Host:   targetHost + ":" + port,
	}
	return httputil.NewSingleHostReverseProxy(target), target, nil
}

func logSandboxRuntimeProxyError(kind string, sandboxID string, port string) func(http.ResponseWriter, *http.Request, error) {
	return func(w http.ResponseWriter, r *http.Request, err error) {
		log.Printf("%s proxy error for sandbox %s port %s: %v", kind, sandboxID, port, err)
		http.Error(w, "proxy error", http.StatusBadGateway)
	}
}
