package handlers

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"gateway/internal/models"
	"github.com/gin-gonic/gin"
)

func stageDB(t *testing.T) {
	db := guestTestDB(t)
	if err := db.AutoMigrate(&models.Room{}, &models.RoomMember{}, &models.RoomDecision{}, &models.ExpenseRecord{}, &models.ExpenseLink{}, &models.BudgetPlan{}); err != nil {
		t.Fatal(err)
	}
	db.Create(&models.Room{ID: "TRAVEL", InviteCode: "TRAVEL", CreatorID: "host"})
	for _, u := range []string{"host", "friend"} {
		db.Create(&models.RoomMember{RoomID: "TRAVEL", UserID: u})
	}
}
func stageRequest(t *testing.T, user, method, path, body string, handler gin.HandlerFunc, status int) map[string]any {
	t.Helper()
	route := strings.Split(path, "?")[0]
	if method == "DELETE" {
		route = "/expense/:id"
	}
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	guestRouter(user, method, route, handler).ServeHTTP(rec, req)
	if rec.Code != status {
		t.Fatalf("%s %d %s", path, rec.Code, rec.Body)
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}
func TestTravelLedgerRetriesAndRevocation(t *testing.T) {
	stageDB(t)
	body := `{"trip_id":"TRAVEL","amount_cents":56000,"items":["night:1","night:2"],"request_id":"first"}`
	a := stageRequest(t, "host", "POST", "/expense", body, AddExpenseHandler, 200)
	stageRequest(t, "host", "POST", "/expense", body, AddExpenseHandler, 200)
	other := strings.Replace(body, "first", "second", 1)
	stageRequest(t, "host", "POST", "/expense", other, AddExpenseHandler, 409)
	id := a["expense"].(map[string]any)["id"].(string)
	path := "/expense/" + id + "?trip_id=TRAVEL"
	stageRequest(t, "friend", "DELETE", path, "", RemoveExpenseHandler, 200)
	got := stageRequest(t, "host", "GET", "/expenses?trip_id=TRAVEL", "", ListExpensesHandler, 200)
	if len(got["expenses"].([]any)) != 1 || got["cny_cents"].(map[string]any)[id].(float64) != 56000 {
		t.Fatal(got)
	}
	stageRequest(t, "host", "DELETE", path, "", RemoveExpenseHandler, 200)
	stageRequest(t, "host", "POST", "/expense", other, AddExpenseHandler, 200)
}
func TestTravelRoomBallotAndStaleOffers(t *testing.T) {
	stageDB(t)
	if publishDecisionBase("TRAVEL", "friend", "a") || !publishDecisionBase("TRAVEL", "host", "a") {
		t.Fatal("invalid publisher")
	}
	request := func(user, body string, status int) map[string]any {
		return stageRequest(t, user, "POST", "/decision?room_id=TRAVEL", body, RoomDecisionHandler, status)
	}
	propose := `{"operation":"propose","action":"delay","name":"都江堰","day":1,"index":1,"minutes":30,"base":"a","version":1}`
	request("outsider", propose, 403)
	request("friend", propose, 200)
	request("host", propose, 409)
	publishDecisionBase("TRAVEL", "host", "a")
	counts := request("host", `{"operation":"vote","vote":"later","base":"a","version":2}`, 200)["counts"].(map[string]any)
	if len(counts) != 2 {
		t.Fatal(counts)
	}
	accept := `{"operation":"accept","base":"a","version":3}`
	request("friend", accept, 403)
	publishDecisionBase("TRAVEL", "host", "b")
	request("host", accept, 409)
	request("host", strings.NewReplacer(`"a"`, `"b"`, `"version":1`, `"version":4`).Replace(propose), 200)
	request("host", `{"operation":"accept","base":"b","version":5}`, 200)
}
