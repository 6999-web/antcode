package server

import (
	crand "crypto/rand"
	"database/sql"
	"encoding/json"
	"log"
	"math/big"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

type adminUserJSON struct {
	ID        string  `json:"id"`
	Email     string  `json:"email"`
	Name      *string `json:"name"`
	Role      string  `json:"role"`
	Status    string  `json:"status"`
	CreatedAt string  `json:"created_at"`
}

func adminUserResponse(userID, email string, name *string, role string, status string, createdAt time.Time) adminUserJSON {
	if status == "" {
		status = "active"
	}
	return adminUserJSON{
		ID:        userID,
		Email:     email,
		Name:      name,
		Role:      role,
		Status:    status,
		CreatedAt: createdAt.Format(time.RFC3339),
	}
}

func (s *Server) handleAdminCreateUser(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
		Name     string `json:"name"`
		Role     string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	req.Password = strings.TrimSpace(req.Password)
	req.Name = strings.TrimSpace(req.Name)
	req.Role = strings.TrimSpace(req.Role)
	if req.Email == "" || req.Password == "" {
		http.Error(w, "email and password required", http.StatusBadRequest)
		return
	}
	if req.Role == "" {
		req.Role = "user"
	}
	if req.Role != "user" && req.Role != "admin" {
		http.Error(w, "invalid role: must be 'user' or 'admin'", http.StatusBadRequest)
		return
	}

	existing, err := s.Auth.GetUserByEmail(req.Email)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if existing != nil {
		http.Error(w, "email already taken", http.StatusConflict)
		return
	}

	id := uuid.New().String()
	if err := s.Auth.Register(id, req.Email, req.Password); err != nil {
		log.Printf("admin: create user register failed: %v", err)
		http.Error(w, "failed to create user", http.StatusInternalServerError)
		return
	}
	if req.Name != "" {
		if err := s.DB.UpdateUserName(id, req.Name); err != nil {
			log.Printf("admin: update user name failed: %v", err)
		}
	}
	if req.Role != "user" {
		if err := s.DB.UpdateUserRole(id, req.Role); err != nil {
			log.Printf("admin: update user role failed: %v", err)
		}
	}
	s.createDefaultWorkspace(id)
	s.recordAuditLog(r, auditLogRequest{
		Action:       "admin_user_created",
		ResourceType: "user",
		ResourceID:   id,
		TargetUserID: id,
		Detail: map[string]interface{}{
			"email": req.Email,
			"name":  req.Name,
			"role":  req.Role,
		},
	})

	user, err := s.DB.GetUserByID(id)
	if err != nil || user == nil {
		http.Error(w, "failed to load created user", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(adminUserResponse(user.ID, user.Email, user.Name, user.Role, user.Status, user.CreatedAt))
}

func (s *Server) handleAdminBatchGenerateUsers(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Count  int    `json:"count"`
		Prefix string `json:"prefix"`
		Domain string `json:"domain"`
		Role   string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	req.Prefix = sanitizeAccountPart(req.Prefix)
	if req.Prefix == "" {
		req.Prefix = "user"
	}
	req.Domain = strings.TrimSpace(strings.ToLower(req.Domain))
	if req.Domain == "" {
		req.Domain = "agentserver.local"
	}
	req.Role = strings.TrimSpace(req.Role)
	if req.Role == "" {
		req.Role = "user"
	}
	if req.Role != "user" && req.Role != "admin" {
		http.Error(w, "invalid role: must be 'user' or 'admin'", http.StatusBadRequest)
		return
	}
	if req.Count <= 0 || req.Count > 500 {
		http.Error(w, "count must be between 1 and 500", http.StatusBadRequest)
		return
	}
	if strings.ContainsAny(req.Domain, " /\\@") || !strings.Contains(req.Domain, ".") {
		http.Error(w, "invalid domain", http.StatusBadRequest)
		return
	}

	existingCount, err := s.DB.CountUsers()
	if err != nil {
		log.Printf("admin: count users failed: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	type generatedUser struct {
		adminUserJSON
		Password string `json:"password"`
	}
	resp := struct {
		CreatedCount int             `json:"created_count"`
		Users        []generatedUser `json:"users"`
	}{
		Users: make([]generatedUser, 0, req.Count),
	}

	nextNumber := existingCount + 1
	for len(resp.Users) < req.Count {
		email := req.Prefix + strconv.Itoa(nextNumber) + "@" + req.Domain
		nextNumber++

		existing, err := s.Auth.GetUserByEmail(email)
		if err != nil {
			log.Printf("admin: lookup generated user failed: %v", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		if existing != nil {
			continue
		}

		password, err := randomPassword(12)
		if err != nil {
			log.Printf("admin: generate password failed: %v", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}

		id := uuid.New().String()
		if err := s.Auth.Register(id, email, password); err != nil {
			log.Printf("admin: batch create user register failed: %v", err)
			http.Error(w, "failed to create user", http.StatusInternalServerError)
			return
		}
		if req.Role != "user" {
			if err := s.DB.UpdateUserRole(id, req.Role); err != nil {
				log.Printf("admin: update generated user role failed: %v", err)
			}
		}
		s.createDefaultWorkspace(id)

		user, err := s.DB.GetUserByID(id)
		if err != nil || user == nil {
			http.Error(w, "failed to load created user", http.StatusInternalServerError)
			return
		}
		resp.Users = append(resp.Users, generatedUser{
			adminUserJSON: adminUserResponse(user.ID, user.Email, user.Name, user.Role, user.Status, user.CreatedAt),
			Password:      password,
		})
	}
	resp.CreatedCount = len(resp.Users)

	s.recordAuditLog(r, auditLogRequest{
		Action:       "admin_users_batch_generated",
		ResourceType: "user_batch",
		Detail: map[string]interface{}{
			"count":  resp.CreatedCount,
			"prefix": req.Prefix,
			"domain": req.Domain,
			"role":   req.Role,
		},
	})

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleAdminResetUserPassword(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "id")

	var req struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	req.Password = strings.TrimSpace(req.Password)
	if req.Password == "" {
		http.Error(w, "password required", http.StatusBadRequest)
		return
	}

	user, err := s.DB.GetUserByID(targetID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if user == nil {
		http.Error(w, "user not found", http.StatusNotFound)
		return
	}

	if err := s.Auth.SetPassword(targetID, req.Password); err != nil {
		log.Printf("admin: reset user password failed: %v", err)
		http.Error(w, "failed to reset password", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "admin_user_password_reset",
		ResourceType: "user",
		ResourceID:   targetID,
		TargetUserID: targetID,
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminDeleteUser(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "id")
	if targetID == "" {
		http.Error(w, "user id required", http.StatusBadRequest)
		return
	}

	currentUserID := auth.UserIDFromContext(r.Context())
	if targetID == currentUserID {
		http.Error(w, "cannot delete current user", http.StatusBadRequest)
		return
	}

	user, err := s.DB.GetUserByID(targetID)
	if err != nil {
		log.Printf("admin: load user before delete failed: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if user == nil {
		http.Error(w, "user not found", http.StatusNotFound)
		return
	}

	if err := s.DB.DeleteUser(targetID); err != nil {
		if err == sql.ErrNoRows {
			http.Error(w, "user not found", http.StatusNotFound)
			return
		}
		log.Printf("admin: delete user failed: %v", err)
		http.Error(w, "failed to delete user", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "admin_user_deleted",
		ResourceType: "user",
		ResourceID:   targetID,
		TargetUserID: targetID,
		Detail: map[string]interface{}{
			"email": user.Email,
			"role":  user.Role,
		},
	})

	w.WriteHeader(http.StatusNoContent)
}

func sanitizeAccountPart(value string) string {
	value = strings.TrimSpace(strings.ToLower(value))
	var b strings.Builder
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func randomPassword(length int) (string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
	var b strings.Builder
	for i := 0; i < length; i++ {
		n, err := crand.Int(crand.Reader, big.NewInt(int64(len(alphabet))))
		if err != nil {
			return "", err
		}
		b.WriteByte(alphabet[n.Int64()])
	}
	return b.String(), nil
}
