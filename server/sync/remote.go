package sync

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const apiEndpoint = "https://login.myofficeguardian.com/v_1_1/test_attendance/set_bulk"

type punchRecord struct {
	AuthKey   string `json:"auth_key"`
	MachineNo any    `json:"machine_no"`
	BioID     any    `json:"bio_id"`
	PunchTime string `json:"punch_time"`
}

var httpClient = &http.Client{
	Timeout: 30 * time.Second,
}


func toString(val any) string {
    if val == nil {
        return ""
    }
    return fmt.Sprintf("%v", val)
}

func PushToRemote(payloads []map[string]any, config *Config) error {
	if len(payloads) == 0 {
		return nil
	}
	if config.AuthKey == "" {
		return fmt.Errorf("auth_key not configured")
	}

	fields := make([]string, 0, len(config.Mappings))
	for _, m := range config.Mappings {
		if m.RemoteField != "auth_key" {
			fields = append(fields, m.RemoteField)
		}
	}

	var buf strings.Builder
	for i, p := range payloads {
		if i > 0 {
			buf.WriteByte('&')
		}

		buf.WriteString("auth_key[]=" + url.QueryEscape(config.AuthKey))

		for _, field := range fields {
			val := p[field]
			var encoded string

			if field == "datetime" {
				formatted, err := formatPunchTime(val)
				if err != nil {
					return fmt.Errorf("invalid datetime in record %d: %w", i, err)
				}
				encoded = url.QueryEscape(formatted)
			} else {
				encoded = url.QueryEscape(toString(val))
			}

			buf.WriteString("&" + field + "[]=" + encoded)
		}
	}

	buf.WriteString("&submit=Submit")

	body := buf.String()
	log.Printf("[PushToRemote] sending %d records", len(payloads))
	log.Printf("[PushToRemote] body: %s", body)

	req, err := http.NewRequest(http.MethodPost, apiEndpoint, strings.NewReader(body))
	if err != nil {
		return fmt.Errorf("request build failed: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("request failed: %w", err)
	}
	defer resp.Body.Close()



	bodyBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return fmt.Errorf("failed to read response body: %w", err)
	}
	fmt.Printf("Status Code: %d\n", resp.StatusCode)
	fmt.Printf("Headers: %v\n", resp.Header)
	fmt.Println("Response Body:")
	fmt.Println(string(bodyBytes))


	
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("remote API returned status %d", resp.StatusCode)
	}

	return nil
}

func formatPunchTime(v any) (string, error) {
	switch val := v.(type) {
	case time.Time:
		return val.Format("2006-01-02 15:04:05"), nil
	case string:
		if t, err := time.Parse("2006-01-02 15:04:05", val); err == nil {
			return t.Format("2006-01-02 15:04:05"), nil
		}
		if t, err := time.Parse(time.RFC3339, val); err == nil {
			return t.Format("2006-01-02 15:04:05"), nil
		}
		return "", fmt.Errorf("unrecognized time format: %q", val)
	case nil:
		return "", fmt.Errorf("punch_time is null")
	default:
		return "", fmt.Errorf("unexpected type %T for punch_time", v)
	}
}