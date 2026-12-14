package handlers

import (
	"testing"

	"gateway/internal/contracts"
)

// 12306 查到真实车次后，应替换笼统的“铁路”估算候选，并保留真实票价。
func TestReplaceRailWithTrainTickets(t *testing.T) {
	options := []contracts.Candidate{
		{ID: "rail", Name: "铁路 + 城市公共交通", Duration: 285},
		{ID: "air", Name: "航班 + 地铁", Duration: 210},
		{ID: "drive", Name: "自驾 + 景区接驳", Duration: 330},
	}
	tickets := []trainTicket{
		{TrainCode: "G321", DepartTime: "07:00", ArriveTime: "14:30", DurationMinutes: 450, Price: 887, SeatLabel: "二等座", SeatLeft: "余票有", OfficialURL: "https://www.12306.cn/index/"},
		{TrainCode: "G323", DepartTime: "15:00", ArriveTime: "22:28", DurationMinutes: 448, Price: 872, SeatLabel: "二等座", SeatLeft: "余票有"},
	}

	result := replaceRailWithTrainTickets(options, tickets)
	if len(result) != 4 {
		t.Fatalf("expected 4 options (2 trains + air + drive), got %d", len(result))
	}
	if result[0].ID != "12306-G321" || result[0].Price != 887 {
		t.Errorf("first train = %+v", result[0])
	}
	if result[0].Source.Provider != "12306" || result[0].Source.Estimated {
		t.Errorf("unexpected train source %+v", result[0].Source)
	}
	if result[0].Duration != 450 {
		t.Errorf("train duration = %d", result[0].Duration)
	}
	if result[2].Name != "航班 + 地铁" || result[3].Name != "自驾 + 景区接驳" {
		t.Errorf("non-rail options should be kept: %+v", result[2:])
	}
}

// 没有真实车次时不能破坏原有估算候选。
func TestReplaceRailWithoutTickets(t *testing.T) {
	options := []contracts.Candidate{{ID: "rail", Name: "铁路 + 城市公共交通", Duration: 285}}
	result := replaceRailWithTrainTickets(options, nil)
	if len(result) != 1 || result[0].ID != "rail" {
		t.Fatalf("options changed unexpectedly: %+v", result)
	}
}
