package store

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"time"
)

const pbkdf2Iterations = 210000

// ErrAdminAlreadyInitialized indicates the teacher account was already set up.
var ErrAdminAlreadyInitialized = errors.New("管理员账号已完成初始化设置，请直接登录")

// ErrAdminInvalidCredentials indicates wrong username or password.
var ErrAdminInvalidCredentials = errors.New("账号或密码错误")

func hashPassword(password string, salt []byte) (string, error) {
	dk, err := pbkdf2.Key(sha256.New, password, salt, pbkdf2Iterations, 32)
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(dk), nil
}

// IsAdminInitialized checks whether the first-time teacher admin account has been created.
func (s *Store) IsAdminInitialized() (bool, error) {
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM admin_account WHERE id = 1`).Scan(&count); err != nil {
		return false, err
	}
	return count > 0, nil
}

// InitAdmin creates the sole teacher admin account on first launch.
func (s *Store) InitAdmin(username, password string) (string, error) {
	username = strings.TrimSpace(username)
	if len([]rune(username)) < 3 || len([]rune(username)) > 24 {
		return "", errors.New("管理员账号长度需为 3~24 个字符")
	}
	if len(password) < 6 || len(password) > 64 {
		return "", errors.New("管理员密码长度需为 6~64 位")
	}

	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hashHex, err := hashPassword(password, salt)
	if err != nil {
		return "", err
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	res, err := s.db.Exec(
		`INSERT OR IGNORE INTO admin_account (id, username, password_salt, password_hash, created_at, updated_at)
		 VALUES (1, ?, ?, ?, ?, ?)`,
		username, hex.EncodeToString(salt), hashHex, now, now,
	)
	if err != nil {
		return "", err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return "", ErrAdminAlreadyInitialized
	}
	return username, nil
}

// VerifyAdmin authenticates the teacher username and password.
func (s *Store) VerifyAdmin(username, password string) (string, error) {
	username = strings.TrimSpace(username)
	var storedUser, saltHex, hashHex string
	err := s.db.QueryRow(
		`SELECT username, password_salt, password_hash FROM admin_account WHERE id = 1`,
	).Scan(&storedUser, &saltHex, &hashHex)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", errors.New("尚未设置管理员账号，请先完成初次设置")
		}
		return "", err
	}
	salt, err := hex.DecodeString(saltHex)
	if err != nil {
		return "", ErrAdminInvalidCredentials
	}
	candidate, err := hashPassword(password, salt)
	if err != nil {
		return "", ErrAdminInvalidCredentials
	}
	userOK := subtle.ConstantTimeCompare([]byte(username), []byte(storedUser)) == 1
	passOK := subtle.ConstantTimeCompare([]byte(candidate), []byte(hashHex)) == 1
	if !userOK || !passOK {
		return "", ErrAdminInvalidCredentials
	}
	return storedUser, nil
}

// ChangeAdminPassword updates the teacher password after verifying the old password.
func (s *Store) ChangeAdminPassword(username, oldPassword, newPassword string) error {
	if _, err := s.VerifyAdmin(username, oldPassword); err != nil {
		return errors.New("原密码不正确")
	}
	if len(newPassword) < 6 || len(newPassword) > 64 {
		return errors.New("新密码长度需为 6~64 位")
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return err
	}
	hashHex, err := hashPassword(newPassword, salt)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(
		`UPDATE admin_account SET password_salt = ?, password_hash = ?, updated_at = ? WHERE id = 1`,
		hex.EncodeToString(salt), hashHex, time.Now().UTC().Format(time.RFC3339Nano),
	)
	return err
}

// ClearGameData deletes persisted leaderboard scores and match records for one game (or all when gameID == "" or "all").
func (s *Store) ClearGameData(gameID string) error {
	if gameID == "" || gameID == "all" {
		if _, err := s.db.Exec(`DELETE FROM scores`); err != nil {
			return err
		}
		_, err := s.db.Exec(`DELETE FROM matches`)
		return err
	}
	if _, err := s.db.Exec(`DELETE FROM scores WHERE game_id = ?`, gameID); err != nil {
		return err
	}
	_, err := s.db.Exec(`DELETE FROM matches WHERE game_id = ?`, gameID)
	return err
}

// DeletePlayerGameRecords removes a specific player's solo scores (and clears winner credit in matches) for one game.
func (s *Store) DeletePlayerGameRecords(gameID, playerID string) error {
	if _, err := s.db.Exec(`DELETE FROM scores WHERE game_id = ? AND player_id = ?`, gameID, playerID); err != nil {
		return err
	}
	_, err := s.db.Exec(`UPDATE matches SET winner_id = '', winner_name = '' WHERE game_id = ? AND winner_id = ?`, gameID, playerID)
	return err
}

// Stats returns aggregate record counts stored inside the data directory.
func (s *Store) Stats() map[string]int {
	out := map[string]int{"players": 0, "scores": 0, "matches": 0}
	var c int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM players`).Scan(&c); err == nil {
		out["players"] = c
	}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM scores`).Scan(&c); err == nil {
		out["scores"] = c
	}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM matches`).Scan(&c); err == nil {
		out["matches"] = c
	}
	return out
}
