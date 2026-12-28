package drawguess

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"strings"
	"time"
	"unicode/utf8"

	"classplay/internal/platform"
)

const (
	ChooseDurationSec = 12
	DrawDurationSec   = 60
	RevealDurationSec = 4
	MaxStrokes        = 240
)

type wordItem struct {
	Word     string
	Category string
	Pack     string // "cs" | "daily" | "idiom"
}

var wordBank = []wordItem{
	// 成语与四字词语（脑洞进阶 · 画面感强）
	{"画蛇添足", "成语", "idiom"}, {"对牛弹琴", "成语", "idiom"}, {"守株待兔", "成语", "idiom"}, {"亡羊补牢", "成语", "idiom"},
	{"狐假虎威", "成语", "idiom"}, {"井底之蛙", "成语", "idiom"}, {"掩耳盗铃", "成语", "idiom"}, {"刻舟求剑", "成语", "idiom"},
	{"盲人摸象", "成语", "idiom"}, {"拔苗助长", "成语", "idiom"}, {"杯弓蛇影", "成语", "idiom"}, {"画龙点睛", "成语", "idiom"},
	{"一箭双雕", "成语", "idiom"}, {"鸡飞狗跳", "成语", "idiom"}, {"指鹿为马", "成语", "idiom"}, {"叶公好龙", "成语", "idiom"},
	{"螳臂当车", "成语", "idiom"}, {"如鱼得水", "成语", "idiom"}, {"鹤立鸡群", "成语", "idiom"}, {"画饼充饥", "成语", "idiom"},
	{"雪中送炭", "成语", "idiom"}, {"火上浇油", "成语", "idiom"}, {"破釜沉舟", "成语", "idiom"}, {"愚公移山", "成语", "idiom"},
	{"精卫填海", "成语", "idiom"}, {"夸父逐日", "成语", "idiom"}, {"后羿射日", "成语", "idiom"}, {"嫦娥奔月", "成语", "idiom"},
	{"草船借箭", "成语", "idiom"}, {"三顾茅庐", "成语", "idiom"}, {"凿壁偷光", "成语", "idiom"}, {"望梅止渴", "成语", "idiom"},
	{"打草惊蛇", "成语", "idiom"}, {"顺手牵羊", "成语", "idiom"}, {"调虎离山", "成语", "idiom"}, {"狼吞虎咽", "成语", "idiom"},
	{"虎头蛇尾", "成语", "idiom"}, {"龙飞凤舞", "成语", "idiom"}, {"马到成功", "成语", "idiom"}, {"狗急跳墙", "成语", "idiom"},
	{"呆若木鸡", "成语", "idiom"}, {"胆小如鼠", "成语", "idiom"}, {"力大如牛", "成语", "idiom"}, {"生龙活虎", "成语", "idiom"},
	{"九牛一毛", "成语", "idiom"}, {"五体投地", "成语", "idiom"}, {"七上八下", "成语", "idiom"}, {"三头六臂", "成语", "idiom"},
	{"一目十行", "成语", "idiom"}, {"一手遮天", "成语", "idiom"}, {"四面楚歌", "成语", "idiom"}, {"八仙过海", "成语", "idiom"},
	{"百步穿杨", "成语", "idiom"}, {"千钧一发", "成语", "idiom"}, {"万箭齐发", "成语", "idiom"}, {"冰山一角", "成语", "idiom"},
	{"火眼金睛", "成语", "idiom"}, {"水落石出", "成语", "idiom"}, {"风吹草动", "成语", "idiom"}, {"电闪雷鸣", "成语", "idiom"},
	{"排山倒海", "成语", "idiom"}, {"滴水穿石", "成语", "idiom"}, {"铁树开花", "成语", "idiom"}, {"锦上添花", "成语", "idiom"},
	{"落井下石", "成语", "idiom"}, {"隔岸观火", "成语", "idiom"}, {"笑里藏刀", "成语", "idiom"}, {"手舞足蹈", "成语", "idiom"},
	{"大汗淋漓", "成语", "idiom"}, {"目瞪口呆", "成语", "idiom"}, {"手忙脚乱", "成语", "idiom"}, {"东张西望", "成语", "idiom"},
	{"一刀两断", "成语", "idiom"}, {"针锋相对", "成语", "idiom"}, {"水火不容", "成语", "idiom"}, {"同舟共济", "成语", "idiom"},
	{"背水一战", "成语", "idiom"}, {"开门见山", "成语", "idiom"}, {"闭门造车", "成语", "idiom"}, {"水中捞月", "成语", "idiom"},
	{"立竿见影", "成语", "idiom"}, {"一石二鸟", "成语", "idiom"}, {"画地为牢", "成语", "idiom"}, {"自投罗网", "成语", "idiom"},
	{"瓮中捉鳖", "成语", "idiom"}, {"走马观花", "成语", "idiom"}, {"骑虎难下", "成语", "idiom"}, {"惊弓之鸟", "成语", "idiom"},
	{"漏网之鱼", "成语", "idiom"}, {"翻山越岭", "成语", "idiom"}, {"披星戴月", "成语", "idiom"}, {"闻鸡起舞", "成语", "idiom"},
	{"卧薪尝胆", "成语", "idiom"}, {"负荆请罪", "成语", "idiom"}, {"纸上谈兵", "成语", "idiom"}, {"老马识途", "成语", "idiom"},
	{"双管齐下", "成语", "idiom"}, {"藕断丝连", "成语", "idiom"}, {"投石问路", "成语", "idiom"}, {"悬梁刺股", "成语", "idiom"},
	// 趣味四字生活与场景词
	{"冰糖葫芦", "四字美食", "idiom"}, {"旋转木马", "四字游乐", "idiom"}, {"海底世界", "四字场景", "idiom"}, {"太空漫步", "四字科幻", "idiom"},
	{"魔法城堡", "四字奇幻", "idiom"}, {"海市蜃楼", "四字自然", "idiom"}, {"火山爆发", "四字自然", "idiom"}, {"流星许愿", "四字场景", "idiom"},
	{"高空跳伞", "四字运动", "idiom"}, {"深海潜水", "四字运动", "idiom"}, {"荒岛求生", "四字冒险", "idiom"}, {"拔河比赛", "四字校园", "idiom"},
	{"眼保健操", "四字校园", "idiom"}, {"期末考试", "四字校园", "idiom"}, {"暑假作业", "四字校园", "idiom"}, {"空中飞人", "四字表演", "idiom"},
	{"海盗船长", "四字角色", "idiom"}, {"超级英雄", "四字角色", "idiom"}, {"蓝屏死机", "四字科技", "idiom"}, {"人工智能", "四字科技", "idiom"},

	// 计算机与科技专场
	{"键盘", "数码", "cs"}, {"鼠标", "数码", "cs"}, {"显示器", "数码", "cs"}, {"路由器", "数码", "cs"},
	{"U盘", "数码", "cs"}, {"机器人", "科技", "cs"}, {"耳机", "数码", "cs"}, {"二维码", "科技", "cs"},
	{"防火墙", "计算机", "cs"}, {"蓝牙", "科技", "cs"}, {"充电宝", "数码", "cs"}, {"笔记本电脑", "数码", "cs"},
	{"无人机", "科技", "cs"}, {"太空站", "科技", "cs"}, {"卫星", "科技", "cs"}, {"火箭", "科技", "cs"},
	{"摄像头", "数码", "cs"}, {"回收站", "软件", "cs"}, {"文件夹", "软件", "cs"}, {"杀毒软件", "计算机", "cs"},
	{"代码", "计算机", "cs"}, {"服务器", "计算机", "cs"}, {"云盘", "科技", "cs"}, {"打印机", "办公", "cs"},
	{"芯片", "科技", "cs"}, {"灯泡", "科技", "cs"}, {"电池", "物品", "cs"}, {"放大镜", "工具", "cs"},
	{"WiFi", "网络", "cs"}, {"死机", "计算机", "cs"}, {"虚拟现实", "科技", "cs"}, {"机械键盘", "数码", "cs"},
	{"扫地机器人", "科技", "cs"}, {"无人驾驶", "科技", "cs"}, {"无限循环", "计算机", "cs"}, {"内存不足", "计算机", "cs"},
	{"信号满格", "网络", "cs"}, {"电量耗尽", "数码", "cs"}, {"数据线", "数码", "cs"}, {"显卡", "硬件", "cs"},
	{"散热风扇", "硬件", "cs"}, {"智能手表", "数码", "cs"}, {"平板电脑", "数码", "cs"}, {"投影仪", "教室", "cs"},
	{"电子白板", "教室", "cs"}, {"条形码", "科技", "cs"}, {"指纹解锁", "科技", "cs"}, {"人脸识别", "科技", "cs"},
	{"太阳能板", "科技", "cs"}, {"显微镜", "科学", "cs"}, {"3D打印", "科技", "cs"}, {"弹幕", "网络", "cs"},
	{"表情包", "网络", "cs"}, {"进度条", "软件", "cs"}, {"压缩包", "软件", "cs"}, {"点赞", "网络", "cs"},

	// 动物
	{"熊猫", "动物", "daily"}, {"企鹅", "动物", "daily"}, {"长颈鹿", "动物", "daily"}, {"大象", "动物", "daily"},
	{"章鱼", "动物", "daily"}, {"恐龙", "动物", "daily"}, {"兔子", "动物", "daily"}, {"蝴蝶", "动物", "daily"},
	{"螃蟹", "动物", "daily"}, {"鲸鱼", "动物", "daily"}, {"猫头鹰", "动物", "daily"}, {"乌龟", "动物", "daily"},
	{"刺猬", "动物", "daily"}, {"袋鼠", "动物", "daily"}, {"海豚", "动物", "daily"}, {"蜜蜂", "动物", "daily"},
	{"蜗牛", "动物", "daily"}, {"孔雀", "动物", "daily"}, {"青蛙", "动物", "daily"}, {"狮子", "动物", "daily"},
	{"变色龙", "动物", "daily"}, {"火烈鸟", "动物", "daily"}, {"水母", "动物", "daily"}, {"海马", "动物", "daily"},
	{"河马", "动物", "daily"}, {"犀牛", "动物", "daily"}, {"骆驼", "动物", "daily"}, {"松鼠", "动物", "daily"},
	{"啄木鸟", "动物", "daily"}, {"北极熊", "动物", "daily"}, {"考拉", "动物", "daily"}, {"羊驼", "动物", "daily"},
	// 美食
	{"西瓜", "水果", "daily"}, {"汉堡", "美食", "daily"}, {"奶茶", "饮品", "daily"}, {"冰激凌", "甜品", "daily"},
	{"火锅", "美食", "daily"}, {"饺子", "美食", "daily"}, {"披萨", "美食", "daily"}, {"烤串", "美食", "daily"},
	{"蛋糕", "甜品", "daily"}, {"草莓", "水果", "daily"}, {"香蕉", "水果", "daily"}, {"菠萝", "水果", "daily"},
	{"拉面", "美食", "daily"}, {"薯条", "美食", "daily"}, {"棒棒糖", "零食", "daily"}, {"荷包蛋", "美食", "daily"},
	{"臭豆腐", "美食", "daily"}, {"小笼包", "美食", "daily"}, {"肉夹馍", "美食", "daily"}, {"煎饼果子", "美食", "daily"},
	{"麻辣烫", "美食", "daily"}, {"关东煮", "美食", "daily"}, {"章鱼烧", "美食", "daily"}, {"牛角包", "甜品", "daily"},
	// 日常、运动、地标与自然
	{"雨伞", "物品", "daily"}, {"自行车", "交通", "daily"}, {"热气球", "交通", "daily"}, {"帆船", "交通", "daily"},
	{"红绿灯", "交通", "daily"}, {"仙人掌", "植物", "daily"}, {"向日葵", "植物", "daily"}, {"彩虹", "自然", "daily"},
	{"雪人", "自然", "daily"}, {"火山", "自然", "daily"}, {"月亮", "自然", "daily"}, {"风筝", "玩具", "daily"},
	{"吉他", "乐器", "daily"}, {"篮球", "运动", "daily"}, {"羽毛球", "运动", "daily"}, {"滑板", "运动", "daily"},
	{"眼镜", "物品", "daily"}, {"书包", "校园", "daily"}, {"黑板", "校园", "daily"}, {"地球仪", "校园", "daily"},
	{"闹钟", "物品", "daily"}, {"牙刷", "物品", "daily"}, {"帐篷", "户外", "daily"}, {"望远镜", "工具", "daily"},
	{"魔法棒", "奇幻", "daily"}, {"宝箱", "物品", "daily"}, {"皇冠", "饰品", "daily"}, {"灯笼", "节日", "daily"},
	{"捕蝇草", "植物", "daily"}, {"四叶草", "植物", "daily"}, {"蒲公英", "植物", "daily"}, {"过山车", "游乐", "daily"},
	{"摩天轮", "游乐", "daily"}, {"潜水艇", "交通", "daily"}, {"直升机", "交通", "daily"}, {"挖掘机", "交通", "daily"},
	{"消防车", "交通", "daily"}, {"救护车", "交通", "daily"}, {"高铁", "交通", "daily"}, {"沙漏", "物品", "daily"},
	{"指南针", "工具", "daily"}, {"听诊器", "医疗", "daily"}, {"灭火器", "安全", "daily"}, {"不倒翁", "玩具", "daily"},
	{"魔方", "玩具", "daily"}, {"乒乓球", "运动", "daily"}, {"射箭", "运动", "daily"}, {"拳击", "运动", "daily"},
	{"滑雪", "运动", "daily"}, {"冲浪", "运动", "daily"}, {"举重", "运动", "daily"}, {"踢毽子", "运动", "daily"},
	{"金字塔", "地标", "daily"}, {"长城", "地标", "daily"}, {"埃菲尔铁塔", "地标", "daily"}, {"比萨斜塔", "地标", "daily"},
	{"兵马俑", "历史", "daily"}, {"瀑布", "自然", "daily"}, {"龙卷风", "自然", "daily"}, {"日食", "天文", "daily"},
}

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "drawguess",
		Name:        "你画我猜",
		Subtitle:    "2~8 人实时画板抢答派对",
		Description: "轮流担任灵魂画手，根据题目在画板上挥洒创意，其余同学争分夺秒抢答猜词得分！内置成语四字词、生活与计算机超丰富词库。",
		Category:    "party",
		Kind:        platform.KindMultiplayer,
		ScoreMode:   platform.ScoreModeWins,
		ScoreUnit:   "胜",
		MinPlayers:  2,
		MaxPlayers:  8,
		SupportsBot: false,
		Tags:        []string{"2~8人派对", "实时画板", "成语四字词", "爆笑抢答"},
		Options: []platform.GameOptionSpec{
			{
				Key:     "roundsPerPlayer",
				Label:   "每人作画次数",
				Type:    "select",
				Default: 1,
				Choices: []platform.OptionChoice{
					{Label: "每人画 1 轮（推荐·节奏快）", Value: 1},
					{Label: "每人画 2 轮（畅玩版）", Value: 2},
				},
			},
			{
				Key:     "wordPack",
				Label:   "题库主题",
				Type:    "select",
				Default: "all",
				Choices: []platform.OptionChoice{
					{Label: "综合趣味词库（含成语四字词·推荐）", Value: "all"},
					{Label: "成语与四字词语（脑洞进阶）", Value: "idiom"},
					{Label: "计算机与科技专场", Value: "cs"},
					{Label: "动物美食日常地标", Value: "daily"},
				},
			},
		},
	}
}

func (m *Module) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	return 0, nil, errors.New("你画我猜为多人派对游戏")
}

func (m *Module) NewMatch(players []platform.SeatPlayer, options map[string]any) (platform.MatchEngine, error) {
	if len(players) < 2 || len(players) > 8 {
		return nil, errors.New("你画我猜需要 2~8 位玩家")
	}
	roundsPerPlayer := 1
	wordPack := "all"
	if options != nil {
		switch v := options["roundsPerPlayer"].(type) {
		case float64:
			roundsPerPlayer = int(v)
		case int:
			roundsPerPlayer = v
		}
		if v, ok := options["wordPack"].(string); ok && (v == "all" || v == "idiom" || v == "cs" || v == "daily") {
			wordPack = v
		}
	}
	if roundsPerPlayer < 1 || roundsPerPlayer > 2 {
		roundsPerPlayer = 1
	}

	pool := buildWordPool(wordPack)
	g := &Match{
		players:      players,
		totalTurns:   len(players) * roundsPerPlayer,
		wordPack:     wordPack,
		wordPool:     pool,
		scores:       make([]int, len(players)),
		guessed:      make(map[int]bool),
		resigned:     make(map[int]bool),
		drawerCursor: -1,
		winnerSeat:   -1,
		phaseEndsAt:  time.Now(),
	}
	g.startNextTurn(time.Now())
	return g, nil
}

func buildWordPool(pack string) []wordItem {
	var list []wordItem
	for _, w := range wordBank {
		if pack == "all" || w.Pack == pack {
			list = append(list, w)
		}
	}
	if len(list) < 6 {
		list = append([]wordItem{}, wordBank...)
	}
	rand.Shuffle(len(list), func(i, j int) { list[i], list[j] = list[j], list[i] })
	return list
}

type Stroke struct {
	Color  string    `json:"color"`
	Width  float64   `json:"width"`
	Points []float64 `json:"points"` // flat [x0, y0, x1, y1, ...] in 800x520 space
}

type GuessFeedItem struct {
	ID       string `json:"id"`
	Seat     int    `json:"seat"`
	Nickname string `json:"nickname"`
	Text     string `json:"text"`
	Correct  bool   `json:"correct"`
	System   bool   `json:"system"`
}

type StateView struct {
	TurnIndex      int             `json:"turnIndex"`
	TotalTurns     int             `json:"totalTurns"`
	DrawerSeat     int             `json:"drawerSeat"`
	Phase          string          `json:"phase"` // "choosing" | "drawing" | "reveal" | "finished"
	SecondsLeft    int             `json:"secondsLeft"`
	WordHint       string          `json:"wordHint"`
	WordCategory   string          `json:"wordCategory"`
	WordLength     int             `json:"wordLength"`
	SecretWord     string          `json:"secretWord,omitempty"`     // ONLY shown to drawer, or during reveal/finished
	WordChoices    []string        `json:"wordChoices,omitempty"`    // ONLY shown to drawer during choosing
	WordChoiceMeta []string        `json:"wordChoiceMeta,omitempty"` // Category & char-length hint per choice
	Strokes        []Stroke        `json:"strokes"`
	Scores         []int           `json:"scores"`
	GuessedSeats   []int           `json:"guessedSeats"`
	Feed           []GuessFeedItem `json:"feed"`
	Finished       bool            `json:"finished"`
	WinnerSeat     int             `json:"winnerSeat"`
	IsDraw         bool            `json:"isDraw"`
}

type Match struct {
	players      []platform.SeatPlayer
	totalTurns   int
	turnIndex    int // 1-based current turn
	drawerSeat   int
	drawerCursor int
	phase        string
	phaseEndsAt  time.Time
	wordPack     string
	wordPool     []wordItem
	poolCursor   int
	choices      []wordItem
	currentWord  wordItem
	strokes      []Stroke
	scores       []int
	guessed      map[int]bool
	resigned     map[int]bool
	guessOrder   int
	feed         []GuessFeedItem
	finished     bool
	winnerSeat   int
	isDraw       bool
}

func (g *Match) StateFor(viewerSeat int) any {
	secLeft := int(time.Until(g.phaseEndsAt).Seconds() + 0.5)
	if secLeft < 0 {
		secLeft = 0
	}
	guessedSeats := make([]int, 0, len(g.guessed))
	for s := range g.guessed {
		guessedSeats = append(guessedSeats, s)
	}
	strokesCopy := make([]Stroke, len(g.strokes))
	copy(strokesCopy, g.strokes)
	scoresCopy := make([]int, len(g.scores))
	copy(scoresCopy, g.scores)
	feedCopy := make([]GuessFeedItem, len(g.feed))
	copy(feedCopy, g.feed)

	view := StateView{
		TurnIndex:    g.turnIndex,
		TotalTurns:   g.totalTurns,
		DrawerSeat:   g.drawerSeat,
		Phase:        g.phase,
		SecondsLeft:  secLeft,
		WordHint:     g.buildHint(secLeft),
		WordCategory: g.currentWord.Category,
		WordLength:   utf8.RuneCountInString(g.currentWord.Word),
		Strokes:      strokesCopy,
		Scores:       scoresCopy,
		GuessedSeats: guessedSeats,
		Feed:         feedCopy,
		Finished:     g.finished,
		WinnerSeat:   g.winnerSeat,
		IsDraw:       g.isDraw,
	}

	if g.phase == "choosing" && viewerSeat == g.drawerSeat {
		opts := make([]string, 0, len(g.choices))
		meta := make([]string, 0, len(g.choices))
		for _, c := range g.choices {
			opts = append(opts, c.Word)
			meta = append(meta, fmt.Sprintf("%s · %d字", c.Category, utf8.RuneCountInString(c.Word)))
		}
		view.WordChoices = opts
		view.WordChoiceMeta = meta
	}
	if viewerSeat == g.drawerSeat || g.phase == "reveal" || g.phase == "finished" {
		view.SecretWord = g.currentWord.Word
	}
	return view
}

func (g *Match) buildHint(secLeft int) string {
	if g.phase == "choosing" {
		return "画手选题中..."
	}
	runes := []rune(g.currentWord.Word)
	if len(runes) == 0 {
		return ""
	}
	if g.phase == "reveal" || g.phase == "finished" {
		return g.currentWord.Word
	}
	// Progressive hints: show category at <=35s; reveal 1st char at <=20s (or <=15s for short words);
	// for 4+ char words/idioms also reveal the 3rd char in the final 10s!
	slots := make([]string, len(runes))
	for i := range slots {
		slots[i] = "＿"
	}
	if len(runes) >= 4 {
		if secLeft <= 20 {
			slots[0] = string(runes[0])
		}
		if secLeft <= 10 {
			slots[2] = string(runes[2])
		}
	} else if secLeft <= 15 && len(runes) >= 2 {
		slots[0] = string(runes[0])
	}
	hint := strings.Join(slots, " ")
	if secLeft <= 35 && g.currentWord.Category != "" {
		return fmt.Sprintf("%s（%d字 · %s）", hint, len(runes), g.currentWord.Category)
	}
	return fmt.Sprintf("%s（%d字）", hint, len(runes))
}

func (g *Match) CurrentTurnSeat() int {
	if g.finished {
		return -1
	}
	return g.drawerSeat
}

func (g *Match) RunBotStep(_ int) (platform.ActionResult, bool, error) {
	return platform.ActionResult{WinnerSeat: -1}, false, nil
}

func (g *Match) OnTick(now time.Time) (platform.ActionResult, bool) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, false
	}
	if now.Before(g.phaseEndsAt) {
		// Push countdown ticks smoothly to keep clocks & hints aligned.
		return platform.ActionResult{WinnerSeat: -1}, true
	}

	switch g.phase {
	case "choosing":
		// Auto-pick first word if drawer didn't choose in time.
		if len(g.choices) > 0 {
			g.selectWord(g.choices[0], now)
		}
		return platform.ActionResult{WinnerSeat: -1}, true

	case "drawing":
		g.enterReveal(now, fmt.Sprintf("时间到！本轮答案是「%s」", g.currentWord.Word))
		return platform.ActionResult{WinnerSeat: -1}, true

	case "reveal":
		if g.turnIndex >= g.totalTurns {
			return g.finishMatch(), true
		}
		g.startNextTurn(now)
		return platform.ActionResult{WinnerSeat: -1}, true
	}
	return platform.ActionResult{WinnerSeat: -1}, false
}

func (g *Match) HandleAction(seat int, actionType string, payload json.RawMessage) (platform.ActionResult, error) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("本局已经结束")
	}

	switch actionType {
	case "pick_word":
		if seat != g.drawerSeat || g.phase != "choosing" {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("当前不能选题")
		}
		var req struct {
			Index int `json:"index"`
		}
		if err := json.Unmarshal(payload, &req); err != nil || req.Index < 0 || req.Index >= len(g.choices) {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("选题索引无效")
		}
		g.selectWord(g.choices[req.Index], time.Now())
		return platform.ActionResult{WinnerSeat: -1}, nil

	case "stroke":
		if seat != g.drawerSeat || g.phase != "drawing" {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("当前仅画手可以作画")
		}
		var req Stroke
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("画笔数据无效")
		}
		if len(req.Points) < 2 || len(req.Points) > 1200 {
			return platform.ActionResult{WinnerSeat: -1}, nil
		}
		if req.Width < 1 || req.Width > 40 {
			req.Width = 4
		}
		if req.Color == "" {
			req.Color = "#18181b"
		}
		if len(g.strokes) < MaxStrokes {
			g.strokes = append(g.strokes, req)
		}
		return platform.ActionResult{WinnerSeat: -1}, nil

	case "undo_stroke":
		if seat != g.drawerSeat || g.phase != "drawing" {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("仅画手可撤销笔画")
		}
		if len(g.strokes) > 0 {
			g.strokes = g.strokes[:len(g.strokes)-1]
		}
		return platform.ActionResult{WinnerSeat: -1}, nil

	case "clear_canvas":
		if seat != g.drawerSeat || g.phase != "drawing" {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("仅画手可清空画板")
		}
		g.strokes = nil
		return platform.ActionResult{WinnerSeat: -1}, nil

	case "guess":
		if g.phase != "drawing" {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("当前不在猜词阶段")
		}
		if seat == g.drawerSeat {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("画手不能自己猜词哦")
		}
		if g.guessed[seat] {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("你已经猜中本题啦")
		}
		var req struct {
			Text string `json:"text"`
		}
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("猜词参数无效")
		}
		text := strings.TrimSpace(req.Text)
		if text == "" {
			return platform.ActionResult{WinnerSeat: -1}, nil
		}
		if len([]rune(text)) > 24 {
			text = string([]rune(text)[:24])
		}
		return g.handleGuess(seat, text), nil

	default:
		return platform.ActionResult{WinnerSeat: -1}, fmt.Errorf("不支持的操作: %s", actionType)
	}
}

func (g *Match) handleGuess(seat int, text string) platform.ActionResult {
	nick := g.players[seat].Nickname
	normGuess := strings.ToLower(strings.ReplaceAll(text, " ", ""))
	normTarget := strings.ToLower(strings.ReplaceAll(g.currentWord.Word, " ", ""))

	if normGuess == normTarget {
		g.guessed[seat] = true
		g.guessOrder++
		pts := 6 - g.guessOrder
		if pts < 2 {
			pts = 2
		}
		g.scores[seat] += pts
		g.scores[g.drawerSeat] += 2
		g.pushFeed(GuessFeedItem{
			ID:       fmt.Sprintf("g_%d", time.Now().UnixNano()),
			Seat:     seat,
			Nickname: nick,
			Text:     fmt.Sprintf("🎉 %s 猜中了答案！（+%d 分）", nick, pts),
			Correct:  true,
		})

		// If all remaining active guessers solved it, immediately move to reveal!
		if g.allActiveGuessersSolved() {
			g.enterReveal(time.Now(), fmt.Sprintf("全员猜中！本轮答案正是「%s」", g.currentWord.Word))
		}
		return platform.ActionResult{WinnerSeat: -1}
	}

	g.pushFeed(GuessFeedItem{
		ID:       fmt.Sprintf("g_%d", time.Now().UnixNano()),
		Seat:     seat,
		Nickname: nick,
		Text:     text,
	})
	return platform.ActionResult{WinnerSeat: -1}
}

func (g *Match) activeGuessersCount() int {
	n := 0
	for i := range g.players {
		if i == g.drawerSeat || g.resigned[i] {
			continue
		}
		n++
	}
	return n
}

func (g *Match) allActiveGuessersSolved() bool {
	total := g.activeGuessersCount()
	if total == 0 {
		return true
	}
	solved := 0
	for s := range g.guessed {
		if s != g.drawerSeat && !g.resigned[s] {
			solved++
		}
	}
	return solved >= total
}

func (g *Match) nextActiveDrawer() int {
	n := len(g.players)
	for step := 1; step <= n; step++ {
		cand := (g.drawerCursor + step) % n
		if !g.resigned[cand] {
			g.drawerCursor = cand
			return cand
		}
	}
	return 0
}

func (g *Match) startNextTurn(now time.Time) {
	g.turnIndex++
	g.drawerSeat = g.nextActiveDrawer()
	g.phase = "choosing"
	g.phaseEndsAt = now.Add(ChooseDurationSec * time.Second)
	g.strokes = nil
	g.guessed = make(map[int]bool)
	g.guessOrder = 0
	g.choices = g.drawThreeChoices()
	g.currentWord = wordItem{}
	g.pushFeed(GuessFeedItem{
		ID:     fmt.Sprintf("sys_%d", now.UnixNano()),
		System: true,
		Text:   fmt.Sprintf("第 %d/%d 轮：由 %s 担任画手，正在选题...", g.turnIndex, g.totalTurns, g.players[g.drawerSeat].Nickname),
	})
}

func (g *Match) selectWord(w wordItem, now time.Time) {
	g.currentWord = w
	g.phase = "drawing"
	g.phaseEndsAt = now.Add(DrawDurationSec * time.Second)
	g.strokes = nil
	g.pushFeed(GuessFeedItem{
		ID:     fmt.Sprintf("sys_%d", now.UnixNano()),
		System: true,
		Text:   fmt.Sprintf("🎨 %s 开始作画！题目共 %d 个字，快来抢答吧", g.players[g.drawerSeat].Nickname, utf8.RuneCountInString(w.Word)),
	})
}

func (g *Match) enterReveal(now time.Time, msg string) {
	g.phase = "reveal"
	g.phaseEndsAt = now.Add(RevealDurationSec * time.Second)
	g.pushFeed(GuessFeedItem{
		ID:     fmt.Sprintf("sys_%d", now.UnixNano()),
		System: true,
		Text:   msg,
	})
}

func (g *Match) finishMatch() platform.ActionResult {
	g.finished = true
	g.phase = "finished"

	bestScore := -1
	winner := -1
	tied := false
	for i, sc := range g.scores {
		if sc > bestScore {
			bestScore = sc
			winner = i
			tied = false
		} else if sc == bestScore {
			tied = true
		}
	}
	if tied {
		g.isDraw = true
		g.winnerSeat = -1
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: -1,
			IsDraw:     true,
			Summary:    fmt.Sprintf("全轮结束！多位同学以 %d 分并列第一！", bestScore),
		}
	}
	g.winnerSeat = winner
	return platform.ActionResult{
		Finished:   true,
		WinnerSeat: winner,
		Summary:    fmt.Sprintf("全轮结束！%s 以 %d 分夺得灵魂画手冠军！", g.players[winner].Nickname, bestScore),
	}
}

func (g *Match) HandleResign(seat int) (platform.ActionResult, error) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("本局已结束")
	}
	if seat < 0 || seat >= len(g.players) {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("座位号无效")
	}
	g.resigned[seat] = true

	activeCount := 0
	lastActive := -1
	for i := range g.players {
		if !g.resigned[i] {
			activeCount++
			lastActive = i
		}
	}
	if activeCount <= 1 {
		g.finished = true
		g.phase = "finished"
		g.winnerSeat = lastActive
		winnerName := ""
		if lastActive >= 0 {
			winnerName = g.players[lastActive].Nickname
		}
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: lastActive,
			Summary:    fmt.Sprintf("%s 提前退出，%s 获胜！", g.players[seat].Nickname, winnerName),
		}, nil
	}

	// In 3+ player party games, if current drawer leaves, skip directly to reveal;
	// if a guesser leaves and everyone else already solved it, advance to reveal too.
	if seat == g.drawerSeat && g.phase != "reveal" {
		g.enterReveal(time.Now(), fmt.Sprintf("画手 %s 离场，跳过本轮", g.players[seat].Nickname))
	} else if g.phase == "drawing" && g.allActiveGuessersSolved() {
		g.enterReveal(time.Now(), fmt.Sprintf("全员猜中！本轮答案正是「%s」", g.currentWord.Word))
	}
	return platform.ActionResult{WinnerSeat: -1}, nil
}

func (g *Match) popNextWord() wordItem {
	if g.poolCursor >= len(g.wordPool) {
		rand.Shuffle(len(g.wordPool), func(a, b int) { g.wordPool[a], g.wordPool[b] = g.wordPool[b], g.wordPool[a] })
		g.poolCursor = 0
	}
	w := g.wordPool[g.poolCursor]
	g.poolCursor++
	return w
}

func (g *Match) drawThreeChoices() []wordItem {
	// In "all" mixed mode, try to offer a fun mix (including at least 1 idiom/4-char word and 1 classic word).
	if g.wordPack == "all" && len(g.wordPool) >= 6 {
		out := make([]wordItem, 0, 3)
		picked := make(map[string]bool, 3)
		wantPacks := []string{"idiom", "non_idiom", "any"}
		for _, want := range wantPacks {
			var found *wordItem
			for tries := 0; tries < len(g.wordPool); tries++ {
				cand := g.popNextWord()
				if picked[cand.Word] {
					continue
				}
				if want == "idiom" && cand.Pack != "idiom" {
					continue
				}
				if want == "non_idiom" && cand.Pack == "idiom" {
					continue
				}
				c := cand
				found = &c
				break
			}
			if found == nil {
				c := g.popNextWord()
				found = &c
			}
			picked[found.Word] = true
			out = append(out, *found)
		}
		rand.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
		return out
	}

	out := make([]wordItem, 0, 3)
	for i := 0; i < 3; i++ {
		out = append(out, g.popNextWord())
	}
	return out
}

func (g *Match) pushFeed(item GuessFeedItem) {
	g.feed = append(g.feed, item)
	if len(g.feed) > 50 {
		g.feed = g.feed[len(g.feed)-50:]
	}
}
