package handlers

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestWSPlanningPreferences(t *testing.T) {
	var msg FrontendMessage
	err := json.Unmarshal([]byte(`{"type":"agent_negotiate","payload":{"user_preferences":{
		"mode":"coop","transport_modes":["walk","transit","taxi"],"trip_days":14,"journey_options":{"travelers":4,"edit":{"action":"swap","day":3}},"start_date":"2026-12-20"
	}}}`), &msg)
	if err != nil {
		t.Fatal(err)
	}
	p := msg.Payload.UserPreferences
	if p.JourneyOptions["travelers"] != float64(4) || p.JourneyOptions["edit"] == nil || p.Mode != "coop" || p.TripDays != 14 || p.StartDate != "2026-12-20" ||
		!slices.Equal(p.TransportModes, []string{"walk", "transit", "taxi"}) {
		t.Fatalf("lost planning preferences: %+v", p)
	}
}
