package api

import (
	"context"

	"github.com/google/uuid"
)

// SharingMatesForTest exposes the cached sharing-mates lookup to the external test package.
func (s *Server) SharingMatesForTest(ctx context.Context, u uuid.UUID) ([]uuid.UUID, error) {
	return s.sharingMates(ctx, u)
}
