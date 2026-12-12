package api

import (
	"io"
	"net/http"
)

// Branding lets an administrator change the logo and the launch picture without a new app build. The home-screen
// icon itself is fixed by the phone's operating system at build time and cannot be changed from here.

const maxBrandImage = 1 << 20

func brandKind(r *http.Request) (string, bool) {
	k := r.PathValue("kind")
	return k, k == "logo" || k == "splash"
}

func (s *Server) adminPutBrand(w http.ResponseWriter, r *http.Request) error {
	kind, ok := brandKind(r)
	if !ok {
		return notFound()
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBrandImage))
	if err != nil {
		return bad("the picture must be smaller than 1 MB")
	}
	// only raster formats, decided from the bytes themselves; SVG could carry script
	ct := http.DetectContentType(data)
	if ct != "image/png" && ct != "image/jpeg" {
		return bad("upload a PNG or JPEG picture")
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO brand_assets(kind,content_type,data,updated_by) VALUES($1,$2,$3,$4)
		ON CONFLICT (kind) DO UPDATE SET content_type=$2, data=$3, updated_by=$4, updated_at=now(),
		version = brand_assets.version + 1`, kind, ct, data, userID(r)); err != nil {
		return err
	}
	// the version must keep rising even after a reset, so phones never show a cached older picture
	defer invalidateConfig()
	s.DB.Exec(r.Context(), `UPDATE brand_assets SET version=GREATEST(version, extract(epoch FROM now())::int) WHERE kind=$1`, kind)
	s.adminAudit(r, "brand_set", nil, map[string]any{"kind": kind, "bytes": len(data)})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminDeleteBrand(w http.ResponseWriter, r *http.Request) error {
	kind, ok := brandKind(r)
	if !ok {
		return notFound()
	}
	defer invalidateConfig()
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM brand_assets WHERE kind=$1`, kind); err != nil {
		return err
	}
	s.adminAudit(r, "brand_reset", nil, map[string]any{"kind": kind})
	w.WriteHeader(204)
	return nil
}

func (s *Server) brandImage(w http.ResponseWriter, r *http.Request) {
	kind, ok := brandKind(r)
	var ct string
	var data []byte
	if !ok || s.DB.QueryRow(r.Context(), `SELECT content_type,data FROM brand_assets WHERE kind=$1`, kind).Scan(&ct, &data) != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'")
	w.Write(data)
}
