package models

import (
	"time"
)

// User 用户表
type User struct {
	ID           string `gorm:"primaryKey"` // 使用 UUID 作为用户ID
	Username     string `gorm:"not null"`
	PasswordHash string // bcrypt 哈希，空值表示尚未通过注册设置密码
	Nickname     string // 展示昵称，注册时可选
	AvatarSeed   string // 头像种子，用于生成唯一卡通头像
	AvatarURL    string // 用户自定义上传头像的相对路径（空则回退到 AvatarSeed 生成）
	Signature    string // 个性签名（个人主页展示）
	CreatedAt    time.Time
	// IsGuest 标记「免注册试用」创建的临时账号。它能像正式账号一样建房、
	// 协作、保存行程；区别在于可以在原账号上直接转正，且长期不用会被清理。
	IsGuest bool `gorm:"index;default:false"`
	// LastActiveAt 记录最近一次登录/续期时间，作为清理临时账号的依据。
	// 用指针区分「从未记录」与「零值时间」。
	LastActiveAt *time.Time `gorm:"index"`
}

// TripPlan 用户行程规划表（用于个人主页展示历史路书与画像）
type TripPlan struct {
	ID        string `gorm:"primaryKey"` // UUID
	UserID    string `gorm:"index"`      // 归属用户
	Title     string // 例如 "洛阳 3 日游"
	DestCity  string `gorm:"index"` // 目的地城市
	Content   string // 规划的完整 JSON 内容（路线节点等）
	Days      int    `gorm:"default:0"` // 行程天数（供人均日消费折算；0 表示未填写，回退标题解析）
	Travelers int    `gorm:"default:0"` // 同行人数（含本人；供人均日消费折算，<1 视为 1）
	CreatedAt time.Time
}

// CommunityPost 社区分享帖（用户发布满意的行程或智能体规划）
type CommunityPost struct {
	ID        string `gorm:"primaryKey"` // UUID
	UserID    string `gorm:"index"`      // 发帖用户
	Title     string
	Content   string // 行程 JSON 或文字描述
	DestCity  string `gorm:"index"`
	Tags      string // 话题标签 JSON 数组字符串，如 ["亲子","美食"]
	Likes     int    `gorm:"default:0"`
	CreatedAt time.Time

	// Author is a read-only association used to load post authors in the same
	// query as the feed. Without it the list endpoint issued one extra user
	// lookup per post.
	Author *User `gorm:"foreignKey:UserID;references:ID" json:"-"`
}

// PostFavorite 社区帖子收藏（一人一藏，重复收藏幂等）。
type PostFavorite struct {
	ID        uint   `gorm:"primaryKey;autoIncrement"`
	PostID    string `gorm:"uniqueIndex:ux_post_favorite"`
	UserID    string `gorm:"uniqueIndex:ux_post_favorite"`
	CreatedAt time.Time
}

// Comment 社区帖子的评论与回复
type Comment struct {
	ID        string `gorm:"primaryKey"` // UUID
	PostID    string `gorm:"index"`      // 所属帖子
	UserID    string `gorm:"index"`      // 评论用户
	Content   string
	ParentID  string // 为空表示直接评论帖子，非空表示回复某条评论
	CreatedAt time.Time
}

// Room 房间表
type Room struct {
	ID         string `gorm:"primaryKey"`  // UUID
	InviteCode string `gorm:"uniqueIndex"` // 6位邀请码 (如 X8B2Y9)
	Name       string
	CreatorID  string
	Status     string `gorm:"default:'planning'"`
	CreatedAt  time.Time
}

// RoomMember 房间成员表 (多对多)
type RoomMember struct {
	RoomID string `gorm:"primaryKey"`
	UserID string `gorm:"primaryKey"`
	Role   string `gorm:"default:'member'"` // 司机、财务、吃货等
}

// Message 聊天与系统推演记录 (大模型的长记忆来源)
type Message struct {
	ID        uint   `gorm:"primaryKey;autoIncrement"`
	RoomID    string `gorm:"index"`
	UserID    string // 传 "0" 或 "system" 代表是 AI 发送
	RoleType  string // "human" 或 "ai"
	Content   string
	CreatedAt time.Time
}

// FeedbackLog 用户真实交互反馈表 (系统进化的负样本/正样本来源)
type FeedbackLog struct {
	ID        uint   `gorm:"primaryKey;autoIncrement"`
	RoomID    string `gorm:"index"` // 绑定群聊上下文
	UserID    string `gorm:"index"` // 谁提出的反馈（加索引，支撑个性化画像聚合 <100ms）
	Target    string // 针对哪个地点或标签 (例如: "广州塔", 或 "步行接驳")
	Score     int    // 1 表示正反馈(喜欢), -1 表示负反馈(踩/不喜欢)
	Reason    string // 隐性原因 (例如: "人太多", "门票太贵", "太累了")
	CreatedAt time.Time
}

// UserPreference 用户旅行画像（结构化偏好，个性化推荐引擎的核心数据源）
// 采用「反馈样本聚合 + 维度权重」结构，查询为单行主键命中，保证响应 <100ms
type UserPreference struct {
	UserID string `gorm:"primaryKey"` // 归属用户
	// 偏好标签（JSON 字符串数组，避免 SQLite 复杂关联）
	LikedTags    string
	DislikedTags string
	CuisinePrefs string
	// 消费倾向 low / mid / high
	BudgetTendency string
	// 三大维度权重（0~1，合计为 1）
	NatureRatio  float64
	CultureRatio float64
	FoodRatio    float64
	// A/B 实验分组（control / treatment），用于持续优化推荐效果
	ABVariant string
	// 累计有效反馈样本数（用于信心度判断）
	FeedbackCount int
	// 参考路线画像：由用户主动提供的"我喜欢的路线"（如小红书帖子）**抽取后的特征**（JSON）。
	// ⚠️ 只存特征、**不存原文** —— 原文只在校验与抽取的那一次请求里存在。
	ReferenceProfile string
	// 参考路线条数（多条会按 core/route_profile.merge_profiles 的口径合并）
	ReferenceCount int
	// 特征图谱的节点权重微调（JSON：{"food":0.6}）。图谱 GET 时覆盖派生权重，
	// PATCH 成功后刷新页面仍然生效。
	TraitWeights string
	// 用户主动移出图谱的节点 ID（JSON 数组）。图谱 GET 时过滤掉这些节点。
	TraitHidden string
	UpdatedAt   time.Time
}

// NodeAnnotation 行程节点级批注（多人实时协作评论）
type NodeAnnotation struct {
	ID        string `gorm:"primaryKey"` // UUID
	RoomID    string `gorm:"index"`      // 所属房间
	TripID    string `gorm:"index"`      // 所属行程（可为空表示未关联具体路书）
	NodeKey   string `gorm:"index"`      // 定位到具体行程节点（地点名或节点ID）
	UserID    string `gorm:"index"`      // 批注发起人
	Content   string // 批注内容
	ParentID  string // 为空表示直接批注，非空表示回复某条批注
	Status    string `gorm:"default:'open'"` // open / resolved（批注状态，便于版本管理）
	CreatedAt time.Time
}

// RecommendationEvent 推荐事件埋点（A/B 实验效果评估与准确率验证的数据源）
type RecommendationEvent struct {
	ID        uint   `gorm:"primaryKey;autoIncrement"`
	UserID    string `gorm:"index"`
	Variant   string `gorm:"index"` // control / treatment
	Target    string // 被推荐的地点或标签
	Clicked   bool   // 是否点击（用于计算个性化推荐点击率）
	Source    string // 注入环节：planning / poi_recommend
	CreatedAt time.Time
}

// PlanningEvent is the canonical event stream for joint-planning learning.
// Payload stores provider/model metadata while event_type remains indexed for
// cheap funnel and quality aggregation.
type PlanningEvent struct {
	ID        uint      `gorm:"primaryKey;autoIncrement" json:"id"`
	UserID    string    `gorm:"index" json:"user_id"`
	TripID    string    `gorm:"index" json:"trip_id"`
	RoomID    string    `gorm:"index" json:"room_id"`
	EventType string    `gorm:"index" json:"event_type"`
	PlanID    string    `json:"plan_id"`
	Value     float64   `json:"value"`
	Payload   string    `gorm:"type:text" json:"payload"`
	CreatedAt time.Time `json:"created_at"`
}

// TripExecutionState stores the durable, user-confirmed progress of a trip
// node. It is intentionally separate from the generated plan so execution
// updates never mutate the original recommendation.
type TripExecutionState struct {
	ID           string    `gorm:"primaryKey" json:"id"`
	UserID       string    `gorm:"index" json:"user_id"`
	TripID       string    `gorm:"uniqueIndex:ux_execution_trip_node" json:"trip_id"`
	PlanID       string    `json:"plan_id,omitempty"`
	NodeKey      string    `gorm:"uniqueIndex:ux_execution_trip_node" json:"node_key"`
	Status       string    `gorm:"index" json:"status"` // planned/in_progress/visited/skipped/delayed
	DelayMinutes int       `json:"delay_minutes,omitempty"`
	Note         string    `json:"note,omitempty"`
	UpdatedAt    time.Time `json:"updated_at"`
	CreatedAt    time.Time `json:"created_at"`
}

type ModelDeployment struct {
	ID        uint      `gorm:"primaryKey;autoIncrement" json:"id"`
	Name      string    `gorm:"index" json:"name"`
	Version   string    `gorm:"uniqueIndex:ux_model_version" json:"version"`
	Status    string    `gorm:"index" json:"status"` // shadow / canary / active / rolled_back
	Traffic   int       `json:"traffic_percent"`
	Endpoint  string    `json:"endpoint,omitempty"`
	Metrics   string    `gorm:"type:text" json:"metrics"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// ModelAuditEvent is a de-identified, append-only lifecycle record for model
// evaluation, shadow execution, deployment changes and automatic rollback.
// It intentionally has no user, trip, route or raw provider payload fields.
type ModelAuditEvent struct {
	ID          string    `gorm:"primaryKey" json:"id"`
	Kind        string    `gorm:"index" json:"kind"`
	Version     string    `gorm:"index" json:"version"`
	Status      string    `gorm:"index" json:"status"`
	Summary     string    `json:"summary"`
	SampleCount int       `json:"sample_count,omitempty"`
	ReasonCount int       `json:"reason_count,omitempty"`
	ReasonCodes string    `gorm:"type:text" json:"reason_codes,omitempty"`
	OccurredAt  time.Time `gorm:"index" json:"occurred_at"`
	CreatedAt   time.Time `json:"created_at"`
}

// PlanningRun pins attribution and pre-feedback features to the actual executor.
type PlanningRun struct {
	ID           string    `gorm:"primaryKey" json:"plan_id"`
	UserID       string    `gorm:"index" json:"-"`
	TripID       string    `gorm:"index" json:"-"`
	ModelVersion string    `gorm:"index" json:"model_version"`
	Features     string    `json:"-"`
	Estimated    bool      `json:"estimated"`
	CreatedAt    time.Time `gorm:"index" json:"created_at"`
}

// NodeAnnotationVote 批注投票（支持团队成员对具体行程节点即时反馈）
type NodeAnnotationVote struct {
	ID           uint   `gorm:"primaryKey;autoIncrement"`
	AnnotationID string `gorm:"uniqueIndex:ux_annotation_vote"`
	UserID       string `gorm:"uniqueIndex:ux_annotation_vote"`
	Value        int    // +1 赞成，-1 反对
	CreatedAt    time.Time
}

// BudgetPlan 行程预算设置（智能预算管家）
type BudgetPlan struct {
	ID    string `gorm:"primaryKey" json:"id"`                      // UUID
	UserID string `gorm:"uniqueIndex:ux_budget_trip" json:"user_id"` // 归属用户
	TripID string `gorm:"uniqueIndex:ux_budget_trip" json:"trip_id"` // 关联行程
	// Money is stored as integer minor units (cents for CNY/USD/EUR). The
	// `_cents` suffix makes the precision explicit in every JSON payload; no
	// float ever reaches the database.
	TotalBudgetCents int64     `gorm:"column:total_budget_cents;not null;default:0" json:"total_budget_cents"`
	Currency         string    `gorm:"default:'CNY'" json:"currency"` // ISO-4217 code
	CreatedAt        time.Time `json:"created_at"`
}

// SafetyAlert 安全告警信息
type SafetyAlert struct {
	Title  string `json:"title"`
	Detail string `json:"detail"`
}

// ExpenseRecord 实际消费记录（预算管家与行程复盘数据源）
type ExpenseRecord struct {
	Covers string `json:"covers,omitempty"` // comma-separated stable estimate IDs
	ID       string `gorm:"primaryKey" json:"id"`          // UUID
	UserID   string `gorm:"index" json:"user_id"`          // 归属用户
	TripID   string `gorm:"index" json:"trip_id"`          // 关联行程
	Category string `json:"category"`                      // 分类：餐饮/住宿/交通/门票/购物/其他
	// Integer minor units, see BudgetPlan.TotalBudgetCents.
	AmountCents int64     `gorm:"column:amount_cents;not null;default:0" json:"amount_cents"`
	Currency    string    `gorm:"default:'CNY'" json:"currency"` // 币种
	Note        string    `json:"note"`                          // 备注
	CreatedAt   time.Time `json:"created_at"`
}

// Each estimated line is settled at most once per personal trip ledger.
type ExpenseLink struct {
	UserID    string `gorm:"primaryKey"`
	TripID    string `gorm:"primaryKey"`
	Item      string `gorm:"primaryKey"`
	ExpenseID string `gorm:"index"`
}

type RoomDecision struct {
	ApplyingUntil int64  `json:"-"`
	RoomID        string `gorm:"primaryKey" json:"-"`
	Base          string `json:"base"`
	Version       int64  `json:"version"`
	Action        string `json:"action"`
	Day           int    `json:"day"`
	Position      int    `json:"index"`
	Place         string `json:"name"`
	Minutes       int    `json:"minutes"`
	Votes         string `json:"-"`
	Proposer      string `json:"-"`
}

// PlanVariant 多方案投票：同一房间可保存多套不同风格的行程方案，供成员投票。
type PlanVariant struct {
	ID        string `gorm:"primaryKey"` // UUID
	RoomID    string `gorm:"index"`      // 所属房间（投票范围）
	Name      string // 方案名，如 "特种兵暴走 A" / "慵懒度假 B"
	Style     string // 风格标签：intense / relaxed / niche（供前端分组显示）
	Route     string // 路线节点完整 JSON（与 TripPlan.Content 同构）
	CreatedBy string // 创建人 userID
	CreatedAt time.Time
}

// PlanVariantVote 方案投票（同一房间内一人一票，后票覆盖前票）。
type PlanVariantVote struct {
	ID        uint   `gorm:"primaryKey;autoIncrement"`
	VariantID string `gorm:"uniqueIndex:ux_variant_vote"`
	UserID    string `gorm:"uniqueIndex:ux_variant_vote"`
	CreatedAt time.Time
}

// TripSatisfaction 行程完成后的满意度问卷（1-5 星），推荐闭环的显式反馈来源。
type TripSatisfaction struct {
	ID        uint   `gorm:"primaryKey;autoIncrement"`
	UserID    string `gorm:"index;uniqueIndex:ux_satisfaction_user_trip"`
	TripID    string `gorm:"uniqueIndex:ux_satisfaction_user_trip"`
	Score     int    // 1~5 星
	Comment   string
	CreatedAt time.Time
}

// RiskSubscription 目的地风险订阅（P5）：用户订阅关注城市，事件流驱动风险等级变化通知。
type RiskSubscription struct {
	ID         string `gorm:"primaryKey"` // UUID
	UserID     string `gorm:"index"`      // 归属用户
	City       string `gorm:"index"`      // 订阅城市
	Coordinate string // 订阅时坐标 "lng,lat"（旅中路况重取用，可空）
	Baseline   string // 订阅时风险基线快照 JSON（用于旅中变更对比）
	CreatedAt  time.Time
}

// RiskNotification is an in-app delivery record for a verified risk change.
// It deliberately stores source metadata and lifecycle state, not provider
// credentials or the full upstream payload.
type RiskNotification struct {
	ID             string     `gorm:"primaryKey" json:"id"`
	UserID         string     `gorm:"index" json:"user_id"`
	TripID         string     `gorm:"index" json:"trip_id,omitempty"`
	City           string     `gorm:"index" json:"city"`
	Type           string     `json:"type,omitempty"`
	Severity       string     `gorm:"index" json:"severity"`
	Title          string     `json:"title"`
	Detail         string     `json:"detail"`
	Source         string     `json:"source"`
	Estimated      bool       `json:"estimated"`
	ObservedAt     *time.Time `json:"observed_at,omitempty"`
	SignalSources  string     `json:"signal_sources,omitempty"`
	ReplanProposal string     `json:"replan_proposal,omitempty"`
	Status         string     `gorm:"index" json:"status"` // unread/read/acknowledged
	CreatedAt      time.Time  `gorm:"index" json:"created_at"`
	ReadAt         *time.Time `json:"read_at,omitempty"`
}

// ProviderQualityAlertState tracks delivery cooldowns for aggregate supplier
// quality alerts. Scope is stored as a hash so this operational state never
// exposes user or trip identifiers through diagnostics.
type ProviderQualityAlertState struct {
	ID                string    `gorm:"primaryKey" json:"-"`
	ScopeHash         string    `gorm:"index" json:"-"`
	Digest            string    `gorm:"index" json:"digest"`
	Status            string    `json:"status"`
	LastSeenAt        time.Time `json:"last_seen_at"`
	LastNotifiedAt    time.Time `json:"last_notified_at"`
	NotificationCount int       `json:"notification_count"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
}

// ProviderQualityAlertDelivery is a channel-agnostic delivery ledger. It is
// created as pending and can later be claimed by an explicitly authorized
// Web Push or email worker; no provider payload or credential is stored.
type ProviderQualityAlertDelivery struct {
	ID             string     `gorm:"primaryKey" json:"-"`
	NotificationID string     `gorm:"index" json:"notification_id"`
	ScopeHash      string     `gorm:"index" json:"-"`
	Channel        string     `gorm:"index" json:"channel"`
	Status         string     `gorm:"index" json:"status"` // pending/sent/failed/retrying
	Attempts       int        `json:"attempts"`
	LastError      string     `json:"last_error,omitempty"`
	NextAttemptAt  *time.Time `json:"next_attempt_at,omitempty"`
	SentAt         *time.Time `json:"sent_at,omitempty"`
	LeaseUntil     *time.Time `json:"lease_until,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
}

// WebPushSubscription stores a user-consented browser endpoint. The private
// subscription keys are write-only from the API perspective and are never
// returned to the browser after registration.
type WebPushSubscription struct {
	ID        string    `gorm:"primaryKey" json:"id"`
	UserID    string    `gorm:"index" json:"-"`
	Endpoint  string    `gorm:"uniqueIndex;size:2048" json:"-"`
	P256DH    string    `json:"-"`
	Auth      string    `json:"-"`
	UserAgent string    `json:"user_agent,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// TravelOrder is the gateway-owned execution record. Provider payloads are
// intentionally not persisted; only the auditable identifiers and lifecycle
// state are retained.
type TravelOrder struct {
	ID               string    `gorm:"primaryKey" json:"order_id"`
	Provider         string    `gorm:"index" json:"provider"`
	ProviderOrderID  string    `gorm:"index" json:"provider_order_id"`
	UserID           string    `gorm:"index" json:"-"`
	TripID           string    `gorm:"index" json:"trip_id"`
	OrderType        string    `json:"order_type"`
	// Money is stored in integer minor units with an explicit currency.
	AmountCents      int64     `gorm:"column:amount_cents;not null;default:0" json:"amount_cents"`
	Currency         string    `gorm:"default:'CNY'" json:"currency"`
	Status           string    `gorm:"index" json:"status"`
	IdempotencyKey   string    `gorm:"uniqueIndex" json:"-"`
	CancellationNote string    `json:"cancellation_note,omitempty"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}
