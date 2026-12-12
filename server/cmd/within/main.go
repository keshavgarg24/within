// Command within runs the Within API + realtime server.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"

	"within/server/internal/api"
	"within/server/internal/config"
	"within/server/internal/db"
	"within/server/internal/hub"
	"within/server/internal/mail"
	"within/server/internal/media"
	"within/server/internal/push"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := db.Open(ctx, cfg.DSN)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}

	router := &push.Router{}
	if cfg.APNsKeyPath != "" {
		a, err := push.NewAPNs(cfg.APNsKeyPath, cfg.APNsKeyID, cfg.APNsTeamID, cfg.APNsTopic, cfg.APNsProd)
		if err != nil {
			return err
		}
		router.IOS = a
		slog.Info("APNs enabled", "production", cfg.APNsProd)
	} else {
		slog.Warn("APNs not configured: iOS push disabled")
	}
	if cfg.FCMCredsPath != "" {
		f, err := push.NewFCM(ctx, cfg.FCMCredsPath)
		if err != nil {
			return err
		}
		router.Android = f
		slog.Info("FCM enabled")
	} else {
		slog.Warn("FCM not configured: Android push disabled")
	}

	var presigner media.Presigner = media.Fake{}
	if cfg.S3Bucket != "" {
		if presigner, err = media.NewS3(ctx, cfg.S3Bucket, cfg.S3Region); err != nil {
			return err
		}
	} else {
		slog.Warn("S3_BUCKET not set: media uploads use fake URLs (development only)")
	}

	ropt, err := redis.ParseURL(cfg.RedisURL)
	if err != nil {
		return err
	}
	rdb := redis.NewClient(ropt)
	defer rdb.Close()
	if err := rdb.Ping(ctx).Err(); err != nil {
		return err
	}

	srv := api.New(pool, rdb, cfg.JWTSecret, hub.New(), router, presigner)
	srv.PublicURL, srv.AdminEmails = cfg.PublicURL, cfg.AdminEmails
	srv.GoogleWebClientID = cfg.GoogleWebID
	srv.GIF = api.GIFKeys{IOS: cfg.GIFKeyIOS, Android: cfg.GIFKeyAndroid, Spare: cfg.GIFKey}
	srv.TrafficKey = cfg.TomTomKey
	srv.AdminMFA, srv.AdminPath, srv.AdminNets = cfg.AdminMFA, cfg.AdminPath, api.ParseAdminNets(cfg.AdminIPs)
	api.WarmKitchen() // read the Emoji Kitchen list in the background
	if cfg.SFUURL != "" && len(cfg.SFUSecret) >= 24 {
		srv.Calls = api.NewSFU(cfg.SFUURL, cfg.SFUSecret)
		slog.Info("calling enabled")
	}
	srv.MailInterval = time.Duration(float64(time.Second) / cfg.MailPerSecond)
	srv.VerifySignups = cfg.MailFrom != "" && !cfg.SkipEmailCodes
	srv.MailDomain = cfg.MailDomain
	// A mailbox provider's SMTP is used when configured (best delivery for an address at that provider);
	// otherwise Amazon SES.
	if cfg.MailFrom != "" && cfg.SMTPPassword != "" {
		srv.Mail = &mail.SMTP{Host: cfg.SMTPHost, Port: cfg.SMTPPort, User: cfg.SMTPUser, Password: cfg.SMTPPassword, From: cfg.MailFrom}
		slog.Info("email enabled", "from", cfg.MailFrom, "via", cfg.SMTPHost)
	} else if cfg.MailFrom != "" {
		ses, err := mail.NewSES(ctx, cfg.MailRegion, cfg.MailFrom, cfg.MailConfigSet)
		if err != nil {
			return err
		}
		srv.Mail = ses
		slog.Info("email enabled", "from", cfg.MailFrom, "region", cfg.MailRegion)
	} else {
		slog.Warn("MAIL_FROM not set: emails are queued but not sent")
	}
	if len(cfg.AdminEmails) == 0 {
		slog.Warn("ADMIN_EMAILS not set: nobody can open the admin console")
	}
	srv.OriginSecret, srv.TrustProxy, srv.RetentionDays, srv.RegLimitPerHour = cfg.OriginSecret, cfg.TrustProxy, cfg.RetentionDays, cfg.RegLimitPerHour
	if len(cfg.GoogleClientIDs) > 0 {
		srv.Google = api.NewGoogle(cfg.GoogleClientIDs)
		if cfg.GoogleWebID != "" {
			srv.Google.Audiences[cfg.GoogleWebID] = true // Android tokens are issued to the Web client
		}
		slog.Info("Google sign-in enabled", "clients", len(cfg.GoogleClientIDs))
	} else {
		slog.Warn("GOOGLE_CLIENT_IDS not set: Google sign-in disabled")
	}
	if cfg.OriginSecret == "" {
		slog.Warn("ORIGIN_SECRET not set: origin lock disabled (development only)")
	}
	srv.RegisterPoolMetrics()
	srv.Start(ctx)
	hs := &http.Server{
		Addr:              cfg.Addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	errc := make(chan error, 1)
	go func() { errc <- hs.ListenAndServe() }()
	slog.Info("listening", "addr", cfg.Addr)
	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		sctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		hs.Shutdown(sctx)
		srv.Wait()
	}
	return nil
}
