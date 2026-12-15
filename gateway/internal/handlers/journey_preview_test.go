package handlers

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestJourneyPreviewIsPrivateAndReadOnly(t *testing.T) {
	const body = `{"kind":"wishes","preferences":{"intent":"下午两点出发"}}`
	const result = `{"departures":{"0":840}}`
	ai := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		if r.Method != http.MethodPost || r.URL.Path != "/api/v1/agent/journey-preview" ||
			r.Header.Get("X-Omni-Internal-Token") != "local-test" || string(data) != body {
			t.Error("unexpected preview request")
		}
		_, _ = io.WriteString(w, result)
	}))
	defer ai.Close()
	t.Setenv("AI_SERVICE_URL", ai.URL)
	t.Setenv("AI_SERVICE_INTERNAL_TOKEN", "local-test")
	server := gin.New()
	server.POST("/preview", JourneyPreviewHandler)
	w := httptest.NewRecorder()
	server.ServeHTTP(w, httptest.NewRequest("POST", "/preview", strings.NewReader(body)))
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || w.Body.String() != result {
		t.Fatal("preview must be returned only to the requester and never cached")
	}
	for _, invalid := range []string{"broken", strings.Repeat(" ", (2<<20)+1)} {
		w = httptest.NewRecorder()
		server.ServeHTTP(w, httptest.NewRequest("POST", "/preview", strings.NewReader(invalid)))
		if w.Code != 400 {
			t.Fatal("expected invalid input to be rejected")
		}
	}
}
