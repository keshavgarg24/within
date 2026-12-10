package mail

import (
	"context"
	"crypto/tls"
	"fmt"
	"net"
	netmail "net/mail"
	"net/smtp"
	"time"
)

// SMTP sends through a mailbox provider's own server (for example Gmail with an app password). When the sender
// address belongs to that provider, the provider signs the mail, so it passes SPF, DKIM and DMARC.
type SMTP struct {
	Host, Port, User, Password, From string
}

func (s *SMTP) Send(ctx context.Context, m Message) (string, error) {
	raw, id, err := Build(s.From, m)
	if err != nil {
		return "", err
	}
	from, err := netmail.ParseAddress(s.From)
	if err != nil {
		return "", err
	}
	deadline := time.Now().Add(30 * time.Second)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	conn, err := (&net.Dialer{Deadline: deadline}).DialContext(ctx, "tcp", net.JoinHostPort(s.Host, s.Port))
	if err != nil {
		return "", err
	}
	conn.SetDeadline(deadline)
	c, err := smtp.NewClient(conn, s.Host)
	if err != nil {
		conn.Close()
		return "", err
	}
	defer c.Close()
	if ok, _ := c.Extension("STARTTLS"); !ok {
		return "", fmt.Errorf("mail: %s does not offer encryption", s.Host) // never send a password in the clear
	}
	if err := c.StartTLS(&tls.Config{ServerName: s.Host, MinVersion: tls.VersionTLS12}); err != nil {
		return "", err
	}
	if err := c.Auth(smtp.PlainAuth("", s.User, s.Password, s.Host)); err != nil {
		return "", err
	}
	if err := c.Mail(from.Address); err != nil {
		return "", err
	}
	if err := c.Rcpt(m.To); err != nil {
		return "", err
	}
	w, err := c.Data()
	if err != nil {
		return "", err
	}
	if _, err := w.Write(raw); err != nil {
		return "", err
	}
	if err := w.Close(); err != nil {
		return "", err
	}
	c.Quit()
	return id, nil
}
