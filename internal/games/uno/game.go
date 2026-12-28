package uno

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"

	"classplay/internal/platform"
)

type Card struct {
	ID    int    `json:"id"`
	Color string `json:"color"` // "red" | "yellow" | "green" | "blue" | "wild"
	Value string `json:"value"` // "0".."9" | "skip" | "reverse" | "draw2" | "wild" | "wild4"
}

var (
	unoColors    = []string{"red", "yellow", "green", "blue"}
	colorLabelZH = map[string]string{"red": "红色", "yellow": "黄色", "green": "绿色", "blue": "蓝色"}
)

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "uno",
		Name:        "UNO 欢乐纸牌",
		Subtitle:    "2~4 人经典接龙（+2/+4 叠加 · AI 补位）",
		Description: "同色或同数字出牌，支持跳过、反转、万能变色以及刺激的 +2/+4 叠加传炸弹！率先出完手牌获胜。",
		Category:    "party",
		Kind:        platform.KindMultiplayer,
		ScoreMode:   platform.ScoreModeWins,
		ScoreUnit:   "胜",
		MinPlayers:  2,
		MaxPlayers:  4,
		SupportsBot: true,
		Tags:        []string{"2~4人派对", "卡牌", "AI补位"},
	}
}

func (m *Module) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	return 0, nil, errors.New("UNO 为多人联机卡牌游戏")
}

func (m *Module) NewMatch(players []platform.SeatPlayer, _ map[string]any) (platform.MatchEngine, error) {
	if len(players) < 2 || len(players) > 4 {
		return nil, errors.New("UNO 需要 2~4 位玩家")
	}
	deck := buildShuffledDeck()
	hands := make([][]Card, len(players))
	for i := range players {
		hands[i] = append([]Card{}, deck[:7]...)
		deck = deck[7:]
	}

	// Pick first non-wild card for the starting discard pile.
	firstIdx := 0
	for i, c := range deck {
		if c.Color != "wild" && c.Value != "draw2" {
			firstIdx = i
			break
		}
	}
	firstCard := deck[firstIdx]
	deck = append(deck[:firstIdx], deck[firstIdx+1:]...)

	return &Match{
		players:     players,
		deck:        deck,
		discard:     []Card{firstCard},
		hands:       hands,
		resigned:    make([]bool, len(players)),
		turn:        0,
		direction:   1,
		activeColor: firstCard.Color,
		winnerSeat:  -1,
		lastAction:  fmt.Sprintf("发牌完成！初始牌为 %s %s，轮到 %s 出牌", colorLabelZH[firstCard.Color], cardNameZH(firstCard.Value), players[0].Nickname),
	}, nil
}

func buildShuffledDeck() []Card {
	var cards []Card
	id := 1
	for _, col := range unoColors {
		cards = append(cards, Card{ID: id, Color: col, Value: "0"})
		id++
		vals := []string{"1", "2", "3", "4", "5", "6", "7", "8", "9", "skip", "reverse", "draw2"}
		for _, v := range vals {
			for dup := 0; dup < 2; dup++ {
				cards = append(cards, Card{ID: id, Color: col, Value: v})
				id++
			}
		}
	}
	for i := 0; i < 4; i++ {
		cards = append(cards, Card{ID: id, Color: "wild", Value: "wild"})
		id++
		cards = append(cards, Card{ID: id, Color: "wild", Value: "wild4"})
		id++
	}
	rand.Shuffle(len(cards), func(i, j int) { cards[i], cards[j] = cards[j], cards[i] })
	return cards
}

type PlayerView struct {
	Seat      int  `json:"seat"`
	CardCount int  `json:"cardCount"`
	IsUNO     bool `json:"isUno"`
	Resigned  bool `json:"resigned"`
}

type StateView struct {
	Players     []PlayerView `json:"players"`
	MyHand      []Card       `json:"myHand"`
	PlayableIDs []int        `json:"playableIds"`
	TopCard     Card         `json:"topCard"`
	ActiveColor string       `json:"activeColor"`
	DeckCount   int          `json:"deckCount"`
	Turn        int          `json:"turn"`
	Direction   int          `json:"direction"` // 1 = clockwise, -1 = counter-clockwise
	PendingDraw int          `json:"pendingDraw"`
	LastAction  string       `json:"lastAction"`
	Finished    bool         `json:"finished"`
	WinnerSeat  int          `json:"winnerSeat"`
}

type Match struct {
	players     []platform.SeatPlayer
	deck        []Card
	discard     []Card
	hands       [][]Card
	resigned    []bool
	turn        int
	direction   int
	activeColor string
	pendingDraw int
	lastAction  string
	finished    bool
	winnerSeat  int
}

func (g *Match) StateFor(viewerSeat int) any {
	pvs := make([]PlayerView, len(g.players))
	for i := range g.players {
		pvs[i] = PlayerView{
			Seat:      i,
			CardCount: len(g.hands[i]),
			IsUNO:     len(g.hands[i]) == 1,
			Resigned:  g.resigned[i],
		}
	}
	var myHand []Card
	var playable []int
	if viewerSeat >= 0 && viewerSeat < len(g.hands) {
		myHand = append([]Card{}, g.hands[viewerSeat]...)
		if !g.finished && viewerSeat == g.turn {
			for _, c := range myHand {
				if g.canPlay(c) {
					playable = append(playable, c.ID)
				}
			}
		}
	}
	if myHand == nil {
		myHand = []Card{}
	}
	if playable == nil {
		playable = []int{}
	}
	return StateView{
		Players:     pvs,
		MyHand:      myHand,
		PlayableIDs: playable,
		TopCard:     g.topCard(),
		ActiveColor: g.activeColor,
		DeckCount:   len(g.deck),
		Turn:        g.turn,
		Direction:   g.direction,
		PendingDraw: g.pendingDraw,
		LastAction:  g.lastAction,
		Finished:    g.finished,
		WinnerSeat:  g.winnerSeat,
	}
}

func (g *Match) CurrentTurnSeat() int {
	if g.finished {
		return -1
	}
	return g.turn
}

func (g *Match) topCard() Card {
	return g.discard[len(g.discard)-1]
}

func (g *Match) canPlay(c Card) bool {
	top := g.topCard()
	// If facing a stacked draw penalty (+2/+4), only stackable draw cards are playable!
	if g.pendingDraw > 0 {
		if top.Value == "draw2" {
			return c.Value == "draw2" || c.Value == "wild4"
		}
		return c.Value == "wild4"
	}
	if c.Color == "wild" {
		return true
	}
	return c.Color == g.activeColor || c.Value == top.Value
}

func (g *Match) HandleAction(seat int, actionType string, payload json.RawMessage) (platform.ActionResult, error) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("本局已经结束")
	}
	if seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("还没轮到你出牌")
	}

	switch actionType {
	case "play":
		var req struct {
			CardID int    `json:"cardId"`
			Color  string `json:"color"`
		}
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("出牌参数无效")
		}
		return g.playCard(seat, req.CardID, req.Color)

	case "draw":
		return g.drawAction(seat), nil

	default:
		return platform.ActionResult{WinnerSeat: -1}, fmt.Errorf("不支持的操作: %s", actionType)
	}
}

func (g *Match) playCard(seat, cardID int, chosenColor string) (platform.ActionResult, error) {
	idx := -1
	var card Card
	for i, c := range g.hands[seat] {
		if c.ID == cardID {
			idx = i
			card = c
			break
		}
	}
	if idx == -1 {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("你的手牌中没有这张牌")
	}
	if !g.canPlay(card) {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("这张牌不能接在当前牌面上")
	}
	if card.Color == "wild" {
		if _, ok := colorLabelZH[chosenColor]; !ok {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("出万能牌时请选择目标颜色")
		}
	}

	// Remove from hand & place onto discard pile
	g.hands[seat] = append(g.hands[seat][:idx], g.hands[seat][idx+1:]...)
	g.discard = append(g.discard, card)
	if card.Color == "wild" {
		g.activeColor = chosenColor
	} else {
		g.activeColor = card.Color
	}

	pName := g.players[seat].Nickname

	// Victory check!
	if len(g.hands[seat]) == 0 {
		g.finished = true
		g.winnerSeat = seat
		summary := fmt.Sprintf("🎉 %s 打出最后一张牌，率先清空手牌赢得 UNO 胜利！", pName)
		g.lastAction = summary
		return platform.ActionResult{Finished: true, WinnerSeat: seat, Summary: summary}, nil
	}

	var event string
	if len(g.hands[seat]) == 1 {
		event = fmt.Sprintf("🔥 %s 喊出了 UNO！只剩最后 1 张牌！", pName)
	}

	// Resolve special card effects
	activeCount := g.activePlayerCount()
	switch card.Value {
	case "skip":
		skipped := g.nextSeat(g.turn, 1)
		g.turn = g.nextSeat(g.turn, 2)
		g.lastAction = fmt.Sprintf("%s 打出【跳过】，跳过了 %s 的回合！", pName, g.players[skipped].Nickname)
	case "reverse":
		if activeCount == 2 {
			// Official 2-player rule: Reverse acts like Skip!
			g.lastAction = fmt.Sprintf("%s 打出【反转】（双人局等同跳过），继续出牌！", pName)
		} else {
			g.direction = -g.direction
			g.turn = g.nextSeat(g.turn, 1)
			g.lastAction = fmt.Sprintf("%s 打出【反转】，出牌顺序调转！", pName)
		}
	case "draw2":
		g.pendingDraw += 2
		g.turn = g.nextSeat(g.turn, 1)
		g.lastAction = fmt.Sprintf("%s 打出【+2】！下一位可叠加或认罚摸 %d 张", pName, g.pendingDraw)
	case "wild4":
		g.pendingDraw += 4
		g.turn = g.nextSeat(g.turn, 1)
		g.lastAction = fmt.Sprintf("%s 打出【变色 +4】，改色为%s！下一位可叠加 +4 或摸 %d 张", pName, colorLabelZH[g.activeColor], g.pendingDraw)
	case "wild":
		g.turn = g.nextSeat(g.turn, 1)
		g.lastAction = fmt.Sprintf("%s 打出【万能变色】，改色为%s！", pName, colorLabelZH[g.activeColor])
	default:
		g.turn = g.nextSeat(g.turn, 1)
		g.lastAction = fmt.Sprintf("%s 打出了 %s %s", pName, colorLabelZH[card.Color], card.Value)
	}

	return platform.ActionResult{WinnerSeat: -1, Event: event}, nil
}

func (g *Match) drawAction(seat int) platform.ActionResult {
	pName := g.players[seat].Nickname
	count := 1
	if g.pendingDraw > 0 {
		count = g.pendingDraw
		g.pendingDraw = 0
		g.drawCards(seat, count)
		g.turn = g.nextSeat(g.turn, 1)
		g.lastAction = fmt.Sprintf("%s 认罚摸了 %d 张牌，轮到 %s", pName, count, g.players[g.turn].Nickname)
		return platform.ActionResult{WinnerSeat: -1}
	}

	g.drawCards(seat, 1)
	g.turn = g.nextSeat(g.turn, 1)
	g.lastAction = fmt.Sprintf("%s 摸了 1 张牌并过牌，轮到 %s", pName, g.players[g.turn].Nickname)
	return platform.ActionResult{WinnerSeat: -1}
}

func (g *Match) drawCards(seat, count int) {
	for i := 0; i < count; i++ {
		if len(g.deck) == 0 {
			g.reshuffleDiscard()
		}
		if len(g.deck) == 0 {
			return
		}
		c := g.deck[0]
		g.deck = g.deck[1:]
		g.hands[seat] = append(g.hands[seat], c)
	}
}

func (g *Match) reshuffleDiscard() {
	if len(g.discard) <= 1 {
		return
	}
	top := g.discard[len(g.discard)-1]
	recycled := append([]Card{}, g.discard[:len(g.discard)-1]...)
	rand.Shuffle(len(recycled), func(i, j int) { recycled[i], recycled[j] = recycled[j], recycled[i] })
	g.deck = append(g.deck, recycled...)
	g.discard = []Card{top}
}

func (g *Match) activePlayerCount() int {
	n := 0
	for _, r := range g.resigned {
		if !r {
			n++
		}
	}
	return n
}

func (g *Match) nextSeat(from, steps int) int {
	n := len(g.players)
	cur := from
	for s := 0; s < steps; s++ {
		for tries := 0; tries < n; tries++ {
			cur = (cur + g.direction + n) % n
			if !g.resigned[cur] {
				break
			}
		}
	}
	return cur
}

func (g *Match) HandleResign(seat int) (platform.ActionResult, error) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("本局已结束")
	}
	g.resigned[seat] = true
	active := -1
	count := 0
	for i := range g.players {
		if !g.resigned[i] {
			active = i
			count++
		}
	}
	if count <= 1 {
		g.finished = true
		g.winnerSeat = active
		winnerName := ""
		if active >= 0 {
			winnerName = g.players[active].Nickname
		}
		summary := fmt.Sprintf("%s 退出牌局，%s 获胜！", g.players[seat].Nickname, winnerName)
		g.lastAction = summary
		return platform.ActionResult{Finished: true, WinnerSeat: active, Summary: summary}, nil
	}
	if g.turn == seat {
		g.turn = g.nextSeat(seat, 1)
	}
	g.lastAction = fmt.Sprintf("%s 退出了本局", g.players[seat].Nickname)
	return platform.ActionResult{WinnerSeat: -1, Event: g.lastAction}, nil
}

func (g *Match) RunBotStep(seat int) (platform.ActionResult, bool, error) {
	if g.finished || seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, false, nil
	}
	// Prefer non-wild playable cards first, prioritize action/draw2, save wilds for when needed.
	var best *Card
	bestPri := -1
	for i := range g.hands[seat] {
		c := g.hands[seat][i]
		if !g.canPlay(c) {
			continue
		}
		pri := 10
		switch c.Value {
		case "draw2":
			pri = 35
		case "skip", "reverse":
			pri = 28
		case "wild":
			pri = 6
		case "wild4":
			pri = 4
		}
		if g.pendingDraw > 0 {
			pri += 50
		}
		if pri > bestPri {
			bestPri = pri
			copyCard := c
			best = &copyCard
		}
	}
	if best == nil {
		return g.drawAction(seat), true, nil
	}
	color := best.Color
	if color == "wild" {
		color = g.pickBestBotColor(seat)
	}
	res, err := g.playCard(seat, best.ID, color)
	return res, err == nil, err
}

func (g *Match) pickBestBotColor(seat int) string {
	counts := map[string]int{"red": 0, "yellow": 0, "green": 0, "blue": 0}
	for _, c := range g.hands[seat] {
		if c.Color != "wild" {
			counts[c.Color]++
		}
	}
	bestCol := "red"
	bestCnt := -1
	for _, col := range unoColors {
		if counts[col] > bestCnt {
			bestCnt = counts[col]
			bestCol = col
		}
	}
	return bestCol
}

func cardNameZH(val string) string {
	switch val {
	case "skip":
		return "跳过"
	case "reverse":
		return "反转"
	case "draw2":
		return "+2"
	case "wild":
		return "万能变色"
	case "wild4":
		return "变色+4"
	default:
		return val
	}
}
