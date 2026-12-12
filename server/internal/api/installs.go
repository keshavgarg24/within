package api

import (
	"context"
	"net/http"
	"time"
)

// App installs, as the console shows them. An install is one phone signed in to one account: the same device name, platform
// and person across all their sessions. It is counted from the first time it signed in and lives while it keeps being used.

type installRow struct {
	UserID    string    `json:"user_id"`
	Name      string    `json:"name"`
	Email     string    `json:"email"`
	Device    string    `json:"device"`
	Platform  string    `json:"platform"`
	Version   string    `json:"version"`
	FirstSeen time.Time `json:"first_seen"`
	LastSeen  time.Time `json:"last_seen"`
	Sessions  int       `json:"sessions"`
	Push      bool      `json:"push"`
	Active    bool      `json:"active"`
}

type countRow struct {
	Key string `json:"key"`
	N   int    `json:"n"`
}

// statsSince is the moment counting starts. Installs from before it are not shown, so the numbers can be started from zero.
func (s *Server) statsSince(ctx context.Context) time.Time {
	if v := s.appConfig(ctx)["stats_since"]; v != "" {
		if t, err := time.Parse(time.RFC3339, v); err == nil {
			return t
		}
	}
	return time.Time{}
}

// adminResetInstalls starts the install counts again from zero, from now.
func (s *Server) adminResetInstalls(w http.ResponseWriter, r *http.Request) error {
	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO app_config(key,value) VALUES('stats_since',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, now); err != nil {
		return err
	}
	invalidateConfig()
	s.adminAudit(r, "installs_reset", nil, map[string]any{"since": now})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminInstalls(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	since := s.statsSince(ctx)
	rows, err := s.DB.Query(ctx, `
		WITH inst AS (
		  SELECT s.user_id, s.device_name, s.platform,
		         min(s.created_at) AS first_seen, max(s.last_used_at) AS last_seen, count(*) AS sessions,
		         (array_agg(s.app_version ORDER BY s.last_used_at DESC))[1] AS version,
		         bool_or(NOT s.revoked AND s.expires_at > now()) AS active
		  FROM sessions s WHERE s.created_at >= $1 GROUP BY s.user_id, s.device_name, s.platform
		)
		SELECT i.user_id::text, u.display_name, u.email, i.device_name, i.platform, coalesce(i.version,''), i.first_seen, i.last_seen, i.sessions, i.active,
		       EXISTS(SELECT 1 FROM devices d WHERE d.user_id=i.user_id AND d.platform=i.platform)
		FROM inst i JOIN users u ON u.id=i.user_id ORDER BY i.last_seen DESC LIMIT 500`, since)
	if err != nil {
		return err
	}
	defer rows.Close()
	list := []installRow{}
	for rows.Next() {
		var x installRow
		if err := rows.Scan(&x.UserID, &x.Name, &x.Email, &x.Device, &x.Platform, &x.Version, &x.FirstSeen, &x.LastSeen, &x.Sessions, &x.Active, &x.Push); err != nil {
			return err
		}
		list = append(list, x)
	}
	if rows.Err() != nil {
		return rows.Err()
	}
	one := func(q string) (n int) { s.DB.QueryRow(ctx, q, since).Scan(&n); return }
	const inst = `(SELECT user_id, device_name, platform, min(created_at) f, max(last_used_at) l FROM sessions WHERE created_at >= $1 GROUP BY 1,2,3)`
	summary := map[string]any{
		"total":      one(`SELECT count(*) FROM ` + inst + ` i`),
		"active_24h": one(`SELECT count(*) FROM ` + inst + ` i WHERE l > now() - interval '24 hours'`),
		"active_7d":  one(`SELECT count(*) FROM ` + inst + ` i WHERE l > now() - interval '7 days'`),
		"active_30d": one(`SELECT count(*) FROM ` + inst + ` i WHERE l > now() - interval '30 days'`),
		"new_7d":     one(`SELECT count(*) FROM ` + inst + ` i WHERE f > now() - interval '7 days'`),
		"with_push":  one(`SELECT count(DISTINCT d.user_id) FROM devices d`),
		"people":     one(`SELECT count(*) FROM users`),
	}
	groups := func(q string) []countRow {
		out := []countRow{}
		gr, err := s.DB.Query(ctx, q, since)
		if err != nil {
			return out
		}
		defer gr.Close()
		for gr.Next() {
			var c countRow
			if gr.Scan(&c.Key, &c.N) == nil {
				out = append(out, c)
			}
		}
		return out
	}
	summary["by_platform"] = groups(`SELECT coalesce(nullif(platform,''),'unknown'), count(*)::int FROM ` + inst + ` i GROUP BY 1 ORDER BY 2 DESC`)
	summary["by_version"] = groups(`SELECT v, count(*)::int FROM (SELECT DISTINCT ON (user_id,device_name,platform) coalesce(nullif(app_version,''),'unknown') AS v
		FROM sessions WHERE created_at >= $1 ORDER BY user_id,device_name,platform,last_used_at DESC) t GROUP BY 1 ORDER BY 2 DESC`)
	summary["per_day"] = groups(`SELECT to_char(day,'YYYY-MM-DD'), n::int FROM (SELECT date_trunc('day', f) AS day, count(*) n FROM ` + inst + ` i
		WHERE f > now() - interval '30 days' GROUP BY 1) d ORDER BY day`)
	writeJSON(w, 200, map[string]any{"summary": summary, "installs": list})
	return nil
}
