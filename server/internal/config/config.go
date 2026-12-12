// Package config loads server settings from environment variables.
package config

import (
	"errors"
	"net/mail"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	GoogleWebID                      string // the Google "Web application" client ID, given to the Android app
	SFUURL, SFUSecret                string // the mediasoup process; empty SFU_URL switches calling off
	GIFKey, GIFKeyIOS, GIFKeyAndroid string // GIPHY keys (spare, iPhone app, Android app); none set switches GIF search off
	TomTomKey                        string // TOMTOM_API_KEY: live traffic on the Android map (free account, no card); none set switches it off
	Addr                             string
	DSN                              string
	JWTSecret                        []byte

	APNsKeyPath string // path to the .p8 file
	APNsKeyID   string
	APNsTeamID  string
	APNsTopic   string // app bundle id
	APNsProd    bool   // false = sandbox (development-signed builds)

	FCMCredsPath string // Firebase service-account JSON

	S3Bucket string
	S3Region string

	PublicURL                                  string   // https address people reach the server at (links in emails and share pages)
	AdminMFA                                   bool     // ADMIN_MFA=on: the console needs a second step
	AdminPath                                  string   // ADMIN_PATH: a secret address for the console page
	AdminIPs                                   string   // ADMIN_IPS: only these addresses or ranges may open the console
	AdminEmails                                []string // become administrators once their email address is verified
	SMTPHost, SMTPPort, SMTPUser, SMTPPassword string   // set SMTP_PASSWORD to send through a mailbox provider
	MailFrom                                   string   // sender for SES, e.g. "Within <noreply@within.example.com>"; empty turns email off
	MailRegion                                 string
	MailDomain                                 string // per-kind sender addresses (noreply@, hello@, info@) at this domain
	SkipEmailCodes                             bool   // EMAIL_CODES=off: sign-up without a code (only for local testing)
	MailConfigSet                              string
	MailPerSecond                              float64 // sending rate (SES sandbox allows 1)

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
		Addr:           env("ADDR", ":8080"),
		SFUURL:         os.Getenv("SFU_URL"),
		SFUSecret:      os.Getenv("SFU_SECRET"),
		GIFKey:         os.Getenv("GIPHY_API_KEY"),
		TomTomKey:      os.Getenv("TOMTOM_API_KEY"),
		AdminMFA:       strings.EqualFold(os.Getenv("ADMIN_MFA"), "on"),
		AdminPath:      strings.Trim(strings.TrimSpace(os.Getenv("ADMIN_PATH")), "/"),
		AdminIPs:       os.Getenv("ADMIN_IPS"),
		GoogleWebID:    env("GOOGLE_WEB_CLIENT_ID", "250413373127-qm5t92fdi6f4053deb7h6ujcab93990k.apps.googleusercontent.com"), // public, not a secret
		GIFKeyIOS:      os.Getenv("GIPHY_API_KEY_IOS"),
		GIFKeyAndroid:  os.Getenv("GIPHY_API_KEY_ANDROID"),
		DSN:            os.Getenv("DATABASE_URL"),
		JWTSecret:      []byte(os.Getenv("JWT_SECRET")),
		APNsKeyPath:    os.Getenv("APNS_KEY_PATH"),
		APNsKeyID:      os.Getenv("APNS_KEY_ID"),
		APNsTeamID:     os.Getenv("APNS_TEAM_ID"),
		APNsTopic:      os.Getenv("APNS_TOPIC"),
		APNsProd:       strings.EqualFold(os.Getenv("APNS_ENV"), "production"),
		FCMCredsPath:   os.Getenv("FCM_CREDENTIALS"),
		S3Bucket:       os.Getenv("S3_BUCKET"),
		S3Region:       env("S3_REGION", "ap-southeast-2"),
		RedisURL:       env("REDIS_URL", "redis://127.0.0.1:6379/0"),
		OriginSecret:   os.Getenv("ORIGIN_SECRET"),
		TrustProxy:     os.Getenv("TRUST_PROXY") == "1",
		PublicURL:      strings.TrimRight(env("PUBLIC_URL", "http://localhost:8080"), "/"),
		MailFrom:       os.Getenv("MAIL_FROM"),
		MailRegion:     env("MAIL_REGION", env("S3_REGION", "ap-southeast-2")),
		MailConfigSet:  os.Getenv("MAIL_CONFIG_SET"),
		MailDomain:     os.Getenv("MAIL_DOMAIN"),
		SkipEmailCodes: os.Getenv("EMAIL_CODES") == "off",
		MailPerSecond:  1,
		SMTPHost:       env("SMTP_HOST", "smtp.gmail.com"),
		SMTPPort:       env("SMTP_PORT", "587"),
		SMTPUser:       os.Getenv("SMTP_USER"),
		SMTPPassword:   strings.ReplaceAll(os.Getenv("SMTP_PASSWORD"), " ", ""), // Google shows app passwords with spaces
	}
	if c.SMTPUser == "" {
		if a, err := mail.ParseAddress(c.MailFrom); err == nil {
			c.SMTPUser = a.Address
		}
	}
	if v, err := strconv.ParseFloat(os.Getenv("MAIL_PER_SECOND"), 64); err == nil && v > 0 {
		c.MailPerSecond = v
	}
	for _, e := range strings.Split(os.Getenv("ADMIN_EMAILS"), ",") {
		if e = strings.ToLower(strings.TrimSpace(e)); e != "" {
			c.AdminEmails = append(c.AdminEmails, e)
		}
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
