package handlers

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"gateway/internal/database"
	"gateway/internal/models"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// A replay for a reconnecting client carries the same base and keeps pending votes.
func publishDecisionBase(roomID, userID, base string) bool {
	var room models.Room
	if database.DB.Where("id = ? AND creator_id = ?", roomID, userID).First(&room).Error != nil {
		return false
	}
	if base == "" {
		return true
	}
	if !ledgerKey.MatchString(base) {
		return false
	}
	entry := models.RoomDecision{RoomID: roomID, Base: base, Version: 1}
	return database.DB.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "room_id"}},
		DoUpdates: clause.Assignments(map[string]any{"base": base, "version": gorm.Expr("version + 1"), "applying_until": 0, "action": "", "votes": "", "proposer": "", "place": "", "position": 0, "day": 0, "minutes": 0}),
		Where:     clause.Where{Exprs: []clause.Expression{clause.Neq{Column: "base", Value: base}}},
	}).Create(&entry).Error == nil
}

type decisionRequest struct {
	Base      string `json:"base"`
	Version   int64  `json:"version"`
	Operation string `json:"operation"`
	Action    string `json:"action"`
	Day       int    `json:"day"`
	Position  int    `json:"index"`
	Place     string `json:"name"`
	Minutes   int    `json:"minutes"`
	Vote      string `json:"vote"`
}

func RoomDecisionHandler(c *gin.Context) {
	roomID := strings.TrimSpace(c.Query("room_id"))
	user, ok := requireRoomMember(c, roomID)
	if !ok {
		return
	}
	c.Header("Cache-Control", "no-store")
	var room models.Room
	var d models.RoomDecision
	if database.DB.First(&room, "id = ?", roomID).Error != nil || database.DB.First(&d, "room_id = ?", roomID).Error != nil {
		c.JSON(409, gin.H{"error": "正在等待房主同步行程"})
		return
	}
	host := room.CreatorID == user
	votes := map[string]string{}
	if d.Votes != "" {
		if json.Unmarshal([]byte(d.Votes), &votes) != nil {
			c.JSON(500, gin.H{"error": "暂时无法读取投票"})
			return
		}
	}
	conflict := func() { c.JSON(409, gin.H{"error": "行程或投票已更新，请核对后重试"}) }
	if c.Request.Method == http.MethodPost {
		var req decisionRequest
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
		if c.ShouldBindJSON(&req) != nil {
			c.JSON(400, gin.H{"error": "请重新提交"})
			return
		}
		if req.Base != d.Base || req.Version != d.Version || d.ApplyingUntil > time.Now().Unix() {
			conflict()
			return
		}
		switch req.Operation {
		case "propose":
			if d.Action != "" {
				conflict()
				return
			}
			if (req.Action != "skip" && req.Action != "delay") || (req.Action == "delay" && (req.Minutes < 1 || req.Minutes > 360)) ||
				req.Day < 1 || req.Day > 15 || req.Position < 0 || req.Position > 499 || strings.TrimSpace(req.Place) == "" || len(req.Place) > 600 {
				c.JSON(400, gin.H{"error": "请选择一个有效站点和时间"})
				return
			}
			d.Action, d.Day, d.Position, d.Place, d.Minutes, d.Proposer = req.Action, req.Day, req.Position, req.Place, req.Minutes, user
			votes = map[string]string{user: "yes"}
		case "vote":
			if d.Action == "" {
				conflict()
				return
			}
			switch req.Vote {
			case "yes", "no", "later":
				votes[user] = req.Vote
			case "":
				delete(votes, user)
			default:
				c.JSON(400, gin.H{"error": "请选择你的意见"})
				return
			}
		case "close", "accept":
			if !host && !(req.Operation == "close" && d.Proposer == user) {
				c.JSON(403, gin.H{"error": "请由房主处理"})
				return
			}
			if d.Action == "" {
				conflict()
				return
			}
			if req.Operation == "accept" {
				// Keep the proposal until the host publishes a new plan. Recover after a dropped edit.
				d.ApplyingUntil = time.Now().Unix() + 45
			} else {
				d = models.RoomDecision{RoomID: roomID, Version: d.Version, Base: d.Base}
				votes = map[string]string{}
			}
		default:
			c.JSON(400, gin.H{"error": "操作无效"})
			return
		}
		raw, _ := json.Marshal(votes)
		d.Votes = string(raw)
		d.Version++
		result := database.DB.Model(&models.RoomDecision{}).Where("room_id = ? AND base = ? AND version = ?", roomID, req.Base, req.Version).Select("*").Updates(&d)
		if result.Error != nil {
			c.JSON(500, gin.H{"error": "未能保存意见，请重试"})
			return
		}
		if result.RowsAffected != 1 {
			conflict()
			return
		}
	}
	counts := map[string]int{}
	for _, v := range votes {
		counts[v]++
	}
	c.JSON(200, gin.H{"decision": d, "applying": d.ApplyingUntil > time.Now().Unix(), "counts": counts, "mine": votes[user], "proposer": d.Proposer == user, "host": host})
}
