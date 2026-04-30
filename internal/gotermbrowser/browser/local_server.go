package browser

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"os"
)

type LocalServer struct {
	Origin string
	server *http.Server
}

func ServeLocalDirectory(root string) (*LocalServer, error) {
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return nil, fmt.Errorf("local directory is not readable: %s", root)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	server := &http.Server{Handler: http.FileServer(http.Dir(root))}
	local := &LocalServer{
		Origin: "http://" + listener.Addr().String(),
		server: server,
	}
	go func() {
		_ = server.Serve(listener)
	}()
	return local, nil
}

func (s *LocalServer) Close() error {
	if s == nil || s.server == nil {
		return nil
	}
	return s.server.Shutdown(context.Background())
}
