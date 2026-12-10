package api

import (
	"context"

	"github.com/google/uuid"
)

// SharingMatesForTest exposes the cached sharing-mates lookup to the external test package.
func (s *Server) SharingMatesForTest(ctx context.Context, u uuid.UUID) ([]uuid.UUID, error) {
	return s.sharingMates(ctx, u)
}

// ForgetUserSessionsForTest drops cached session state after a test changes a role directly in the database.
func (s *Server) ForgetUserSessionsForTest(ctx context.Context, u uuid.UUID) {
	s.forgetUserSessions(ctx, u)
}

// SyncAdminsForTest runs the administrator sync job once.
func (s *Server) SyncAdminsForTest(ctx context.Context) error { return s.syncAdmins(ctx) }
