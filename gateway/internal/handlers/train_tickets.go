package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"gateway/internal/contracts"
)

// trainTicket 是 ai-service `/api/v1/planning/train-tickets` 的单条 12306 查询结果。
// 价格是 12306 查询时刻返回的真实二等座票价（不是区间估算）。
type trainTicket struct {
	TrainCode       string  `json:"train_code"`
	DepartTime      string  `json:"depart_time"`
	ArriveTime      string  `json:"arrive_time"`
	DurationMinutes int     `json:"duration_minutes"`
	Price           float64 `json:"price"`
	SeatLabel       string  `json:"seat_label"`
	SeatLeft        string  `json:"seat_left"`
	FromStation     string  `json:"from_station"`
	ToStation       string  `json:"to_station"`
	OfficialURL     string  `json:"official_url"`
}

func fetchTrainTickets(ctx context.Context, input contracts.PlanningContext) []trainTicket {
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("AI_SERVICE_URL")), "/")
	if base == "" {
		base = "http://127.0.0.1:8000"
	}
	body, err := json.Marshal(supplierContext(input))
	if err != nil {
		return nil
	}
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(
		reqCtx, http.MethodPost, base+"/api/v1/planning/train-tickets", bytes.NewReader(body))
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
		Trains []trainTicket `json:"trains"`
	}
	if json.Unmarshal(raw, &payload) != nil {
		return nil
	}
	return payload.Trains
}

// replaceRailWithTrainTickets 用 12306 的具体车次替换笼统的“铁路”估算候选。
// 真实票价直接写 Price（客户端会显示具体金额），不再走区间估算口径。
func replaceRailWithTrainTickets(options []contracts.Candidate, tickets []trainTicket) []contracts.Candidate {
	trains := make([]contracts.Candidate, 0, len(tickets))
	for index, ticket := range tickets {
		if ticket.Price <= 0 || ticket.TrainCode == "" {
			continue
		}
		hour, minute := ticket.DurationMinutes/60, ticket.DurationMinutes%60
		reason := fmt.Sprintf("%s ¥%.0f", ticket.SeatLabel, ticket.Price)
		if ticket.SeatLeft != "" {
			reason += " · " + ticket.SeatLeft
		}
		if ticket.DurationMinutes > 0 {
			reason += fmt.Sprintf(" · %d小时%d分", hour, minute)
		}
		tags := []string{"高铁"}
		if ticket.SeatLabel != "" {
			tags = append(tags, ticket.SeatLabel)
		}
		official := ticket.OfficialURL
		if official == "" {
			official = "https://www.12306.cn/index/"
		}
		trains = append(trains, contracts.Candidate{
			ID:       "12306-" + ticket.TrainCode,
			Name:     fmt.Sprintf("%s %s→%s", ticket.TrainCode, ticket.DepartTime, ticket.ArriveTime),
			Score:    float64(89 - index),
			Price:    ticket.Price,
			Duration: ticket.DurationMinutes,
			Tags:     tags,
			Reasons:  []string{reason},
			Source: contracts.Source{
				Provider:  "12306",
				Retrieved: time.Now().UTC(),
				Estimated: false,
			},
			Extra: map[string]any{
				"price_label":      ticket.SeatLabel,
				"seat_left":        ticket.SeatLeft,
				"duration_label":   fmt.Sprintf("%d小时%d分", hour, minute),
				"verification_url": official,
				"booking_url":      official,
				"price_status":     "official",
			},
		})
	}
	if len(trains) == 0 {
		return options
	}
	out := make([]contracts.Candidate, 0, len(options)+len(trains))
	for _, option := range options {
		if strings.Contains(option.Name, "铁路") {
			out = append(out, trains...)
			continue
		}
		out = append(out, option)
	}
	return out
}
