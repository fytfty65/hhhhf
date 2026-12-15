package handlers

import (
	"errors"
	"regexp"
	"sort"
	"strings"

	"gateway/internal/database"
	"gateway/internal/models"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ledgerKey = regexp.MustCompile("^[a-zA-Z0-9_:-]{1,96}$")
var errLedgerConflict = errors.New("expense already recorded")

// A retried request must return the original receipt, even after a lost response.
func recordExpense(c *gin.Context, e *models.ExpenseRecord, request string, items []string) bool {
	if len(items) > 64 || (request != "" && !ledgerKey.MatchString(request)) {
		c.JSON(400, gin.H{"error": "请核对记账信息"})
		return false
	}
	sort.Strings(items)
	for i, item := range items {
		if !ledgerKey.MatchString(item) || (i > 0 && item == items[i-1]) {
			c.JSON(400, gin.H{"error": "费用项目不正确"})
			return false
		}
	}
	e.Covers = strings.Join(items, ",")
	if request != "" {
		e.ID = uuid.NewSHA1(uuid.NameSpaceOID, []byte(e.UserID+"\x00"+e.TripID+"\x00"+request)).String()
	}
	err := database.DB.Transaction(func(tx *gorm.DB) error {
		res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(e)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			var saved models.ExpenseRecord
			if tx.Where("id = ? AND user_id = ? AND trip_id = ?", e.ID, e.UserID, e.TripID).First(&saved).Error != nil ||
				saved.Covers != e.Covers || saved.AmountCents != e.AmountCents || saved.Category != e.Category || saved.Currency != e.Currency || saved.Note != e.Note {
				return errLedgerConflict
			}
			*e = saved
			return nil
		}
		for _, item := range items {
			link := models.ExpenseLink{UserID: e.UserID, TripID: e.TripID, ExpenseID: e.ID, Item: item}
			row := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&link)
			if row.Error != nil {
				return row.Error
			}
			if row.RowsAffected == 0 {
				return errLedgerConflict
			}
		}
		return nil
	})
	if errors.Is(err, errLedgerConflict) {
		c.JSON(409, gin.H{"error": "这项费用已经记录，请刷新账本核对"})
		return false
	}
	if err != nil {
		c.JSON(500, gin.H{"error": "暂时无法保存费用"})
		return false
	}
	return true
}

func RemoveExpenseHandler(c *gin.Context) {
	trip := c.Query("trip_id")
	user, ok := requireTripOrRoomAccess(c, trip)
	if !ok {
		return
	}
	id := c.Param("id")
	err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("user_id=? AND trip_id=? AND expense_id=?", user, trip, id).Delete(&models.ExpenseLink{}).Error; err != nil {
			return err
		}
		return tx.Where("user_id=? AND trip_id=? AND id=?", user, trip, id).Delete(&models.ExpenseRecord{}).Error
	})
	if err != nil {
		c.JSON(500, gin.H{"error": "撤销失败，请重新核对账本"})
		return
	}
	c.JSON(200, gin.H{"removed": true})
}
