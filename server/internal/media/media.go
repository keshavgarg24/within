// Package media creates short-lived presigned S3 URLs so the app uploads/downloads directly.
package media

import (
	"context"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

type Presigner interface {
	PutURL(ctx context.Context, key, contentType string, size int64, ttl time.Duration) (string, error)
	GetURL(ctx context.Context, key string, ttl time.Duration) (string, error)
	// DeletePrefix removes every object whose key starts with prefix (used when an account is purged).
	DeletePrefix(ctx context.Context, prefix string) (int, error)
}

type S3 struct {
	bucket string
	client *s3.Client
	ps     *s3.PresignClient
}

// NewS3 uses the default AWS credential chain (an EC2 instance role in production; no keys in config).
func NewS3(ctx context.Context, bucket, region string) (*S3, error) {
	cfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion(region))
	if err != nil {
		return nil, err
	}
	c := s3.NewFromConfig(cfg)
	return &S3{bucket: bucket, client: c, ps: s3.NewPresignClient(c)}, nil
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

func (s *S3) DeletePrefix(ctx context.Context, prefix string) (int, error) {
	if prefix == "" || prefix[len(prefix)-1] != '/' {
		return 0, fmt.Errorf("media: refusing to delete prefix %q", prefix)
	}
	deleted := 0
	p := s3.NewListObjectsV2Paginator(s.client, &s3.ListObjectsV2Input{Bucket: aws.String(s.bucket), Prefix: aws.String(prefix)})
	for p.HasMorePages() {
		page, err := p.NextPage(ctx)
		if err != nil {
			return deleted, err
		}
		if len(page.Contents) == 0 {
			continue
		}
		ids := make([]types.ObjectIdentifier, len(page.Contents))
		for i, o := range page.Contents {
			ids[i] = types.ObjectIdentifier{Key: o.Key}
		}
		if _, err := s.client.DeleteObjects(ctx, &s3.DeleteObjectsInput{Bucket: aws.String(s.bucket), Delete: &types.Delete{Objects: ids, Quiet: aws.Bool(true)}}); err != nil {
			return deleted, err
		}
		deleted += len(ids)
	}
	return deleted, nil
}

// Fake is an in-memory presigner for local development and tests.
type Fake struct{}

func (Fake) PutURL(_ context.Context, key, ct string, size int64, _ time.Duration) (string, error) {
	return fmt.Sprintf("https://fake.local/put/%s?ct=%s&size=%d", key, ct, size), nil
}
func (Fake) GetURL(_ context.Context, key string, _ time.Duration) (string, error) {
	return "https://fake.local/get/" + key, nil
}

func (Fake) DeletePrefix(_ context.Context, _ string) (int, error) { return 0, nil }
