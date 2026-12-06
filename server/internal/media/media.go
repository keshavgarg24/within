// Package media creates short-lived presigned S3 URLs so the app uploads/downloads directly.
package media

import (
	"context"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type Presigner interface {
	PutURL(ctx context.Context, key, contentType string, size int64, ttl time.Duration) (string, error)
	GetURL(ctx context.Context, key string, ttl time.Duration) (string, error)
}

type S3 struct {
	bucket string
	ps     *s3.PresignClient
}

// NewS3 uses the default AWS credential chain (an EC2 instance role in production; no keys in config).
func NewS3(ctx context.Context, bucket, region string) (*S3, error) {
	cfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion(region))
	if err != nil {
		return nil, err
	}
	return &S3{bucket: bucket, ps: s3.NewPresignClient(s3.NewFromConfig(cfg))}, nil
}

func (s *S3) PutURL(ctx context.Context, key, contentType string, size int64, ttl time.Duration) (string, error) {
	r, err := s.ps.PresignPutObject(ctx, &s3.PutObjectInput{
		Bucket: aws.String(s.bucket), Key: aws.String(key),
		ContentType: aws.String(contentType), ContentLength: aws.Int64(size),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return "", err
	}
	return r.URL, nil
}

func (s *S3) GetURL(ctx context.Context, key string, ttl time.Duration) (string, error) {
	r, err := s.ps.PresignGetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(s.bucket), Key: aws.String(key)},
		s3.WithPresignExpires(ttl))
	if err != nil {
		return "", err
	}
	return r.URL, nil
}

// Fake is an in-memory presigner for local development and tests.
type Fake struct{}

func (Fake) PutURL(_ context.Context, key, ct string, size int64, _ time.Duration) (string, error) {
	return fmt.Sprintf("https://fake.local/put/%s?ct=%s&size=%d", key, ct, size), nil
}
func (Fake) GetURL(_ context.Context, key string, _ time.Duration) (string, error) {
	return "https://fake.local/get/" + key, nil
}
