// Package config loads server settings from environment variables.
package config

import (
	"errors"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Addr      string
	DSN       string
	JWTSecret []byte

	APNsKeyPath string // path to the .p8 file
	APNsKeyID   string
	APNsTeamID  string
	APNsTopic   string // app bundle id
	APNsProd    bool   // false = sandbox (development-signed builds)

	FCMCredsPath string // Firebase service-account JSON

	S3Bucket string
	S3Region string

	RedisURL        string
	OriginSecret    string // shared with CloudFront; requests without it are refused
	TrustProxy      bool   // behind exactly one proxy (CloudFront)
	GoogleClientIDs []string
	RetentionDays   int
	RegLimitPerHour int
}

// Load reads configuration; DATABASE_URL and JWT_SECRET are required.
func Load() (Config, error) {
	c := Config{
		Addr:         env("ADDR", ":8080"),
		DSN:          os.Getenv("DATABASE_URL"),
		JWTSecret:    []byte(os.Getenv("JWT_SECRET")),
		APNsKeyPath:  os.Getenv("APNS_KEY_PATH"),
		APNsKeyID:    os.Getenv("APNS_KEY_ID"),
		APNsTeamID:   os.Getenv("APNS_TEAM_ID"),
		APNsTopic:    os.Getenv("APNS_TOPIC"),
		APNsProd:     strings.EqualFold(os.Getenv("APNS_ENV"), "production"),
		FCMCredsPath: os.Getenv("FCM_CREDENTIALS"),
		S3Bucket:     os.Getenv("S3_BUCKET"),
		S3Region:     env("S3_REGION", "ap-southeast-2"),
		RedisURL:     env("REDIS_URL", "redis://127.0.0.1:6379/0"),
		OriginSecret: os.Getenv("ORIGIN_SECRET"),
		TrustProxy:   os.Getenv("TRUST_PROXY") == "1",
	}
	for _, id := range strings.Split(os.Getenv("GOOGLE_CLIENT_IDS"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			c.GoogleClientIDs = append(c.GoogleClientIDs, id)
		}
	}
	if v, err := strconv.Atoi(os.Getenv("RETENTION_DAYS")); err == nil {
		c.RetentionDays = v
	}
	if v, err := strconv.Atoi(os.Getenv("REG_LIMIT_PER_HOUR")); err == nil {
		c.RegLimitPerHour = v
	}
	if c.DSN == "" {
		return c, errors.New("DATABASE_URL is required")
	}
	if c.OriginSecret != "" && len(c.OriginSecret) < 24 {
		return c, errors.New("ORIGIN_SECRET must be at least 24 characters")
	}
	if len(c.JWTSecret) < 32 {
		return c, errors.New("JWT_SECRET must be at least 32 bytes")
	}
	return c, nil
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
