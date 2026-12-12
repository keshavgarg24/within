package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"runtime"
	"runtime/debug"
	"strings"
	"syscall"
	"time"

	"within/server/internal/media"
)

// Commit is the revision this server was built from. The release script sets it; otherwise it is read from the build.
var Commit = ""

var startedAt = time.Now()

func buildCommit() string {
	if Commit != "" {
		return Commit
	}
	if bi, ok := debug.ReadBuildInfo(); ok {
		for _, s := range bi.Settings {
			if s.Key == "vcs.revision" && len(s.Value) >= 7 {
				return s.Value[:7]
			}
		}
	}
	return "unknown"
}

// instanceInfo reads what the EC2 machine says about itself. Off AWS (a laptop, the tests) it answers quickly with nothing.
func instanceInfo(ctx context.Context) map[string]string {
	out := map[string]string{}
	c := &http.Client{Timeout: 700 * time.Millisecond}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPut, "http://169.254.169.254/latest/api/token", nil)
	req.Header.Set("X-aws-ec2-metadata-token-ttl-seconds", "60")
	res, err := c.Do(req)
	if err != nil {
		return out
	}
	tok, _ := io.ReadAll(io.LimitReader(res.Body, 256))
	res.Body.Close()
	for k, path := range map[string]string{"instance_id": "instance-id", "instance_type": "instance-type", "zone": "placement/availability-zone", "ami": "ami-id", "public_ip": "public-ipv4"} {
		r, _ := http.NewRequestWithContext(ctx, http.MethodGet, "http://169.254.169.254/latest/meta-data/"+path, nil)
		r.Header.Set("X-aws-ec2-metadata-token", string(tok))
		if rs, err := c.Do(r); err == nil {
			b, _ := io.ReadAll(io.LimitReader(rs.Body, 128))
			rs.Body.Close()
			if rs.StatusCode == 200 {
				out[k] = strings.TrimSpace(string(b))
			}
		}
	}
	return out
}

func diskUsage(path string) map[string]any {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return nil
	}
	total := uint64(st.Blocks) * uint64(st.Bsize)
	free := uint64(st.Bavail) * uint64(st.Bsize)
	return map[string]any{"path": path, "total_bytes": total, "free_bytes": free, "used_bytes": total - free}
}

// adminSystem is the "everything about the servers" page: the application, the database, the cache, the disk, the AWS machine
// and the media bucket, read live.
func (s *Server) adminSystem(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	out := map[string]any{
		"app": map[string]any{"commit": buildCommit(), "go": runtime.Version(), "uptime_seconds": int(time.Since(startedAt).Seconds()), "goroutines": runtime.NumCPU(), "cpus": runtime.NumCPU(),
			"memory_bytes": mem.Alloc, "memory_system_bytes": mem.Sys, "instance": s.Inst, "hostname": hostname()},
	}
	app := out["app"].(map[string]any)
	app["goroutines"] = runtime.NumGoroutine()

	db := map[string]any{}
	var ver string
	var size int64
	var conns, maxConns int
	var hit float64
	s.DB.QueryRow(ctx, `SELECT version(), pg_database_size(current_database()), (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()),
		current_setting('max_connections')::int, coalesce((SELECT round(100.0*sum(blks_hit)/nullif(sum(blks_hit)+sum(blks_read),0),1) FROM pg_stat_database WHERE datname=current_database()),0)`).
		Scan(&ver, &size, &conns, &maxConns, &hit)
	if i := strings.Index(ver, " on "); i > 0 {
		ver = ver[:i]
	}
	db["version"], db["size_bytes"], db["connections"], db["max_connections"], db["cache_hit_percent"] = ver, size, conns, maxConns, hit
	type tbl struct {
		Name  string `json:"name"`
		Rows  int64  `json:"rows"`
		Bytes int64  `json:"bytes"`
	}
	tables := []tbl{}
	if rows, err := s.DB.Query(ctx, `SELECT relname, n_live_tup, pg_total_relation_size(relid) FROM pg_stat_user_tables ORDER BY 3 DESC LIMIT 15`); err == nil {
		for rows.Next() {
			var t tbl
			if rows.Scan(&t.Name, &t.Rows, &t.Bytes) == nil {
				tables = append(tables, t)
			}
		}
		rows.Close()
	}
	db["tables"] = tables
	out["database"] = db

	cache := map[string]any{}
	if info, err := s.Redis.Info(ctx, "server", "memory", "clients", "keyspace").Result(); err == nil {
		for _, line := range strings.Split(info, "\n") {
			k, v, ok := strings.Cut(strings.TrimSpace(line), ":")
			if !ok {
				continue
			}
			switch k {
			case "redis_version", "used_memory_human", "connected_clients", "uptime_in_seconds", "maxmemory_human":
				cache[k] = v
			}
			if strings.HasPrefix(k, "db") {
				cache[k] = v
			}
		}
	}
	out["cache"] = cache

	dir := "/var/lib/within"
	if _, err := os.Stat(dir); err != nil {
		dir = "/"
	}
	out["disk"] = diskUsage(dir)
	out["aws"] = instanceInfo(ctx)
	out["region"] = os.Getenv("AWS_REGION")

	bucket := map[string]any{"available": false}
	if u, ok := s.Media.(interface {
		Usage(context.Context) ([]media.Usage, bool, error)
	}); ok {
		if list, partial, err := u.Usage(ctx); err == nil {
			var total int64
			var n int
			for _, x := range list {
				total += x.Bytes
				n += x.Objects
			}
			bucket = map[string]any{"available": true, "by_kind": list, "objects": n, "bytes": total, "partial": partial}
		} else {
			bucket["error"] = err.Error()
		}
	}
	out["media"] = bucket
	w.Header().Set("Cache-Control", "no-store")
	return writeJSONErr(w, out)
}

func hostname() string { h, _ := os.Hostname(); return h }

func writeJSONErr(w http.ResponseWriter, v any) error {
	w.Header().Set("Content-Type", "application/json")
	return json.NewEncoder(w).Encode(v)
}
