// Package mail renders Within's emails and sends them through Amazon SES.
package mail

import (
	"context"
	"fmt"
	"sync"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/sesv2"
	"github.com/aws/aws-sdk-go-v2/service/sesv2/types"
)

// Message is one rendered email.
type Message struct {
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
	simple := &types.Message{
		Subject: &types.Content{Data: aws.String(m.Subject), Charset: aws.String("UTF-8")},
		Body: &types.Body{
			Html: &types.Content{Data: aws.String(m.HTML), Charset: aws.String("UTF-8")},
			Text: &types.Content{Data: aws.String(m.Text), Charset: aws.String("UTF-8")},
		},
	}
	if m.Unsubscribe != "" {
		simple.Headers = []types.MessageHeader{
			{Name: aws.String("List-Unsubscribe"), Value: aws.String("<" + m.Unsubscribe + ">")},
			{Name: aws.String("List-Unsubscribe-Post"), Value: aws.String("List-Unsubscribe=One-Click")},
		}
	}
	in := &sesv2.SendEmailInput{
		FromEmailAddress: aws.String(s.from),
		Destination:      &types.Destination{ToAddresses: []string{m.To}},
		Content:          &types.EmailContent{Simple: simple},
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
