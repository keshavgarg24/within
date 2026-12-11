// Package mail renders Within's emails and sends them through a mailbox provider (SMTP) or Amazon SES.
package mail

import (
	"context"
	"errors"
	"fmt"
	"sync"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/sesv2"
	"github.com/aws/aws-sdk-go-v2/service/sesv2/types"
)

// Message is one rendered email.
type Message struct {
	From        string // overrides the sender's own address when set
	ReplyTo     string
	To          string
	Subject     string
	HTML        string
	Text        string
	Unsubscribe string // one-click unsubscribe URL, set for marketing and digest mail
}

// Sender delivers a message and returns the provider's message id.
type Sender interface {
	Send(ctx context.Context, m Message) (string, error)
}

// SES sends through Amazon SES (API v2) from one verified address.
type SES struct {
	client    *sesv2.Client
	from      string
	configSet string
}

// NewSES uses the default AWS credential chain (the instance role in production).
func NewSES(ctx context.Context, region, from, configSet string) (*SES, error) {
	cfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion(region))
	if err != nil {
		return nil, err
	}
	return &SES{client: sesv2.NewFromConfig(cfg), from: from, configSet: configSet}, nil
}

func (s *SES) Send(ctx context.Context, m Message) (string, error) {
	from := s.from
	if m.From != "" {
		from = m.From
	}
	id, err := s.send(ctx, from, m)
	// until the domain's DNS records are in place SES refuses its addresses: keep mail flowing from the verified one
	var refused *types.MessageRejected
	var unverified *types.MailFromDomainNotVerifiedException
	if err != nil && from != s.from && (errors.As(err, &refused) || errors.As(err, &unverified)) {
		return s.send(ctx, s.from, m)
	}
	return id, err
}

func (s *SES) send(ctx context.Context, from string, m Message) (string, error) {
	raw, _, err := Build(from, m)
	if err != nil {
		return "", err
	}
	in := &sesv2.SendEmailInput{
		FromEmailAddress: aws.String(from),
		Destination:      &types.Destination{ToAddresses: []string{m.To}},
		Content:          &types.EmailContent{Raw: &types.RawMessage{Data: raw}},
	}
	if s.configSet != "" {
		in.ConfigurationSetName = aws.String(s.configSet)
	}
	out, err := s.client.SendEmail(ctx, in)
	if err != nil {
		return "", err
	}
	return aws.ToString(out.MessageId), nil
}

// Fake records messages instead of sending them (tests and local development).
type Fake struct {
	mu   sync.Mutex
	Sent []Message
}

func (f *Fake) Send(_ context.Context, m Message) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Sent = append(f.Sent, m)
	return fmt.Sprintf("fake-%d", len(f.Sent)), nil
}

// Last returns the most recent message to an address, or false.
func (f *Fake) Last(to string) (Message, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := len(f.Sent) - 1; i >= 0; i-- {
		if f.Sent[i].To == to {
			return f.Sent[i], true
		}
	}
	return Message{}, false
}

// Count returns how many messages went to an address.
func (f *Fake) Count(to string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, m := range f.Sent {
		if m.To == to {
			n++
		}
	}
	return n
}
