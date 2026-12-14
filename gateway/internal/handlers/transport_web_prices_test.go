package handlers

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"gateway/internal/contracts"
)

// 验证联网参考价能被取回并合并进静态候选，且不改变“未核实”口径。
func TestTransportWebPricesEnrichment(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/planning/transport-prices" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		if got := r.Header.Get("X-Omni-Internal-Token"); got != "test-token" {
			t.Errorf("unexpected internal token %q", got)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{
			"modes": {
				"train": {"price_low": 700, "price_high": 800, "price_label": "参考价·未核实", "range_label": "¥700–800/人", "price_status": "estimated", "duration_minutes": 450, "sources": [{"title": "车次页", "url": "https://example.com/train"}]},
				"flight": {"price_low": 705, "price_high": 705, "price_label": "参考价·未核实", "range_label": "¥705/人起", "price_status": "estimated"}
			}
		}`)
	}))
	defer server.Close()

	t.Setenv("AI_SERVICE_URL", server.URL)
	t.Setenv("AI_SERVICE_INTERNAL_TOKEN", "test-token")

	ctx := contracts.PlanningContext{Origin: "北京", Destination: "成都"}
	prices := fetchTransportWebPrices(context.Background(), ctx)
	if len(prices) != 2 {
		t.Fatalf("expected 2 modes, got %d", len(prices))
	}

	options := []contracts.Candidate{
		{ID: "rail", Name: "铁路 + 城市公共交通", Duration: 285, Tags: []string{"低碳"}},
		{ID: "air", Name: "航班 + 地铁", Duration: 210, Tags: []string{"快捷"}},
		{ID: "drive", Name: "自驾 + 景区接驳", Duration: 330, Tags: []string{"自由"}},
	}
	applied := applyTransportWebPrices(options, prices)
	if applied != 2 {
		t.Fatalf("expected 2 enriched options, got %d", applied)
	}
	if got := options[0].Extra["estimated_price_range"]; got != "¥700–800/人" {
		t.Errorf("train range = %v", got)
	}
	if options[0].Duration != 450 {
		t.Errorf("train duration = %d, want 450", options[0].Duration)
	}
	if options[0].Source.Provider != "omniroute-web-search" || !options[0].Source.Estimated {
		t.Errorf("unexpected source %+v", options[0].Source)
	}
	if got := options[1].Extra["estimated_price_range"]; got != "¥705/人起" {
		t.Errorf("flight range = %v", got)
	}
	// 自驾没有联网可核实价格，必须保持原样，不能被“补”成假数据。
	if _, ok := options[2].Extra["estimated_price_range"]; ok {
		t.Errorf("drive option should not be enriched")
	}
}

// 搜索源全部失败时，接口应快速返回空，让网关回退静态估算。
func TestFetchTransportWebPricesFailOpen(t *testing.T) {
	t.Setenv("AI_SERVICE_URL", "http://127.0.0.1:1") // 必然连不上
	t.Setenv("AI_SERVICE_INTERNAL_TOKEN", "")
	prices := fetchTransportWebPrices(context.Background(), contracts.PlanningContext{Origin: "北京", Destination: "成都"})
	if len(prices) != 0 {
		t.Fatalf("expected empty prices on failure, got %d", len(prices))
	}
}
