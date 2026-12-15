package handlers

import (
	"encoding/json"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"
)

// A preview is private to its requester. Only a confirmed edit enters the room stream.
func JourneyPreviewHandler(c *gin.Context) {
	data, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20))
	if err != nil || !json.Valid(data) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请检查行程内容或精简后再试"})
		return
	}
	result, status, err := callAI(c, "/api/v1/agent/journey-preview", data)
	if err != nil || status >= 500 || !json.Valid(result) {
		c.JSON(http.StatusBadGateway, gin.H{"error": "暂时无法试排，原行程已保留"})
		return
	}
	c.Header("Cache-Control", "no-store")
	c.Data(status, "application/json; charset=utf-8", result)
}
