package main

import (
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

func allowedOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return false
	}
	if strings.EqualFold(u.Host, r.Host) {
		return true
	}
	host, err := url.Parse("http://" + r.Host)
	if err != nil {
		return false
	}
	local := func(h string) bool { return h == "localhost" || h == "127.0.0.1" || h == "::1" }
	return local(u.Hostname()) && local(host.Hostname())
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); origin != "" {
			w.Header().Add("Vary", "Origin")
			if !allowedOrigin(r) {
				http.Error(w, "origin not allowed", http.StatusForbidden)
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type WSClient struct {
	conn *websocket.Conn
	send chan WSMessage
}
type WSHub struct {
	clients    map[*WSClient]bool
	broadcast  chan WSMessage
	register   chan *WSClient
	unregister chan *WSClient
}

func newWSHub() *WSHub {
	return &WSHub{clients: make(map[*WSClient]bool), broadcast: make(chan WSMessage, 100), register: make(chan *WSClient), unregister: make(chan *WSClient, 100)}
}

var hub = newWSHub()

// Only the hub owns client membership and closes queues. Network writes run per client.
func (h *WSHub) remove(client *WSClient) {
	if h.clients[client] {
		delete(h.clients, client)
		close(client.send)
		client.conn.Close()
	}
}
func (h *WSHub) fanout(message WSMessage) {
	for client := range h.clients {
		select {
		case client.send <- message:
		default:
			h.remove(client)
		}
	}
}
func (h *WSHub) run() {
	for {
		select {
		case client := <-h.register:
			h.clients[client] = true
		case client := <-h.unregister:
			h.remove(client)
		case message := <-h.broadcast:
			h.fanout(message)
		}
	}
}
func (c *WSClient) writePump(h *WSHub) {
	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()
	defer func() { c.conn.Close(); h.unregister <- c }()
	for {
		select {
		case message, ok := <-c.send:
			if !ok {
				return
			}
			c.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := c.conn.WriteJSON(message); err != nil {
				return
			}
		case <-ticker.C:
			c.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
func (h *WSHub) publish(message WSMessage) {
	select {
	case h.broadcast <- message:
	default: /* Ingestion must not wait for browsers; next update is a full snapshot. */
	}
}
func (h *WSHub) BroadcastUpdate(data FeatureCollection) {
	h.publish(WSMessage{Type: "update", Payload: data})
}
func (h *WSHub) BroadcastAlert(alert FireAlert) { h.publish(WSMessage{Type: "alert", Payload: alert}) }
