package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"gateway/internal/contracts"
)

// transportWebPrice 是 ai-service `/api/v1/planning/transport-prices` 的单方式返回。
// 价格来自公开网页搜索，属于参考价：网关只把它写进 extra 的展示字段，
// 不参与硬预算校验，也不会写成已核实。
type transportWebPrice struct {
	PriceLow        float64 `json:"price_low"`
	PriceHigh       float64 `json:"price_high"`
	PriceLabel      string  `json:"price_label"`
	RangeLabel      string  `json:"range_label"`
	PriceStatus     string  `json:"price_status"`
	DurationMinutes int     `json:"duration_minutes"`
	Sources         []struct {
		Title string `json:"title"`
		URL   string `json:"url"`
	} `json:"sources"`
}

// fetchTransportWebPrices 调 ai-service 的联网取价接口。
//
// 设计为"纯增强"：ai-service 未启动、超时、返回空都返回 nil，
// 由调用方继续使用静态估算，绝不影响交通选项本身可用。
func fetchTransportWebPrices(ctx context.Context, input contracts.PlanningContext) map[string]transportWebPrice {
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("AI_SERVICE_URL")), "/")
	if base == "" {
		base = "http://127.0.0.1:8000"
	}
	body, err := json.Marshal(supplierContext(input))
	if err != nil {
		return nil
	}
	// 联网搜索是两次带节流的检索，实测 6–10 秒；网关留出余量，
	// 超时仍返回 nil 并回退到静态估算。
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(
		reqCtx, http.MethodPost, base+"/api/v1/planning/transport-prices", bytes.NewReader(body))
	if err != nil {
		return nil
	}
	req.Header.Set("Content-Type", "application/json")
	if token := strings.TrimSpace(os.Getenv("AI_SERVICE_INTERNAL_TOKEN")); token != "" {
		req.Header.Set("X-Omni-Internal-Token", token)
	}
	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil
	}
	var payload struct {
		Modes map[string]transportWebPrice `json:"modes"`
	}
	if json.Unmarshal(raw, &payload) != nil || len(payload.Modes) == 0 {
		return nil
	}
	return payload.Modes
}

// transportModeOf 把静态候选名映射到 ai-service 的三种取价方式。
func transportModeOf(name string) string {
	switch {
	case strings.Contains(name, "自驾") || strings.Contains(name, "开车"):
		return "drive"
	case strings.Contains(name, "航班") || strings.Contains(name, "飞机") || strings.Contains(name, "航"):
		return "flight"
	case strings.Contains(name, "铁路") || strings.Contains(name, "高铁") ||
		strings.Contains(name, "火车") || strings.Contains(name, "列车"):
		return "train"
	default:
		return ""
	}
}

// applyTransportWebPrices 把搜索到的参考价合并进静态候选：
// 价格区间放 extra（客户端优先展示区间），时长在搜到更可信值时覆盖估算值，
// 并把来源链接并入 public_sources 供用户核验。
func applyTransportWebPrices(options []contracts.Candidate, prices map[string]transportWebPrice) int {
	applied := 0
	for index := range options {
		mode := transportModeOf(options[index].Name)
		if mode == "" {
			continue
		}
		price, ok := prices[mode]
		if !ok || price.PriceLow <= 0 || strings.TrimSpace(price.RangeLabel) == "" {
			continue
		}
		extra := ensureCandidateExtra(options[index].Extra)
		extra["price_label"] = price.PriceLabel
		extra["estimated_price_range"] = price.RangeLabel
		extra["price_status"] = price.PriceStatus
		extra["web_sources"] = price.Sources
		extra["price_source_note"] = "联网搜索参考价，不含具体班次与实时余票"
		options[index].Extra = extra
		if price.DurationMinutes > 0 {
			options[index].Duration = price.DurationMinutes
		}
		options[index].Tags = appendUniqueTag(options[index].Tags, "参考价")
		options[index].Source = contracts.Source{
			Provider:  "omniroute-web-search",
			Retrieved: time.Now().UTC(),
			Estimated: true,
		}
		applied++
	}
	return applied
}

func appendUniqueTag(tags []string, tag string) []string {
	for _, existing := range tags {
		if existing == tag {
			return tags
		}
	}
	return append(tags, tag)
}
