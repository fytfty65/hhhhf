package handlers

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// StudioDestinationHandler uses the same authenticated, rate-limited gateway
// and server-side provider credential as the existing trip planner.
func StudioDestinationHandler(c *gin.Context) {
	query := strings.TrimSpace(c.Query("query"))
	if query == "" || len([]rune(query)) > 80 {
		c.JSON(http.StatusBadRequest, gin.H{"available": false, "message": "请输入 1–80 字的目的地名称"})
		return
	}
	body, _ := json.Marshal(gin.H{"query": query})
	data, status, err := callAI(c, "/api/v1/amap/destination", body)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"available": false, "message": "地点检索服务暂时不可用"})
		return
	}
	c.Data(status, "application/json; charset=utf-8", data)
}
