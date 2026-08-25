package sync

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"strings"

	"github.com/go-sql-driver/mysql"
)

type FieldMapping struct {
	LocalField  string `json:"local_field"`
	RemoteField string `json:"remote_field"`
}

type Config struct {
	LocalDBType         string         `json:"local_db_type"`
	Host                string         `json:"host"`
	Port                string         `json:"port"`
	DBUser              string         `json:"db_user"`
	DBPassword          string         `json:"db_password"`
	DBName              string         `json:"db_name"`
	TargetTable         string         `json:"target_table"`
	PrimaryKeyColumn    string         `json:"primary_key_column"`
	PollIntervalSeconds int            `json:"poll_interval_seconds"`
	AuthKey             string         `json:"auth_key"`
	Mappings            []FieldMapping `json:"mappings"`
}
func (c *Config) BuildConnString() string {
	if strings.ToLower(c.LocalDBType) == "mysql" {
		cfg := mysql.NewConfig()
		cfg.User   = c.DBUser
		cfg.Passwd = c.DBPassword
		cfg.Net    = "tcp"
		cfg.Addr   = fmt.Sprintf("%s:%s", c.Host, c.Port)
		cfg.DBName = c.DBName
		return cfg.FormatDSN()
	}

	query := url.Values{}
	query.Set("database", c.DBName)

	u := &url.URL{
		Scheme:   "sqlserver",
		User:     url.UserPassword(c.DBUser, c.DBPassword),
		Host:     fmt.Sprintf("%s:%s", c.Host, c.Port),
		RawQuery: query.Encode(),
	}
	return u.String()
}


const maxBatchSize = 500

func Execute(config *Config , db *sql.DB) error {
	println("inside Execute")
	dbType := strings.ToLower(config.LocalDBType)
	if dbType != "mysql" && dbType != "mssql" {
		return fmt.Errorf("invalid db type: %s", config.LocalDBType)
	}
    if len(config.Mappings) == 0 { return fmt.Errorf("no field mappings configured") }
	totalCols := len(config.Mappings)
	columns := make([]string, totalCols)
	for i, m := range config.Mappings {
		columns[i] = m.LocalField
	}

	limitClause := buildLimitClause(dbType, maxBatchSize)
	selectQuery := fmt.Sprintf("SELECT %s%s, %s FROM %s WHERE UpdateFlag = 0 %s",
		limitClause.topPrefix,
		config.PrimaryKeyColumn,
		strings.Join(columns, ", "),
		config.TargetTable,
		limitClause.limitSuffix,
	)

	rows, err := db.Query(selectQuery)
	if err != nil {
		return fmt.Errorf("select failed: %w", err)
	}

	var processedIDs []any
	var payloads []map[string]any
	scanArgs := make([]any, totalCols+1)

	for rows.Next() {
		var pKey any
		rowValues := make([]any, totalCols)
		scanArgs[0] = &pKey
		for i := 0; i < totalCols; i++ {
			scanArgs[i+1] = &rowValues[i]
		}
		if err := rows.Scan(scanArgs...); err != nil {
			log.Printf("[WARN] Row scan skipped: %v", err)
			continue
		}
        normalizedPKey := normalizeValue(pKey)
		payload := make(map[string]any, totalCols+1)
		payload["_pk_"] = normalizedPKey
		for i, m := range config.Mappings {
			payload[m.RemoteField] = normalizeValue(rowValues[i])
		}
		payloads = append(payloads, payload)
		processedIDs = append(processedIDs, pKey)
	}
	pretty, _ := json.MarshalIndent(payloads, "", "  ")
	fmt.Printf("final payload: %s" , string(pretty))
	rowsErr := rows.Err()
	rows.Close()
	if rowsErr != nil {
		return fmt.Errorf("row iteration failed: %w", rowsErr)
	}

	if len(payloads) == 0 {
		return nil
	}

	if err := PushToRemote(payloads, config); err != nil {
		return fmt.Errorf("remote synchronization failed: %w", err)
	}

	if err := markSynced(db, config, processedIDs); err != nil {
		return fmt.Errorf("mark-UpdateFlag failed after successful push (rows will retry, expect duplicates): %w", err)
	}

	return nil
}

type limitParts struct {
	topPrefix   string
	limitSuffix string
}

func buildLimitClause(dbType string, n int) limitParts {
	if dbType == "mssql" {
		return limitParts{topPrefix: fmt.Sprintf("TOP %d ", n), limitSuffix: ""}
	}
	return limitParts{topPrefix: "", limitSuffix: fmt.Sprintf("LIMIT %d", n)}
}

func markSynced(db *sql.DB, config *Config, processedIDs []any) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	placeholders := make([]string, len(processedIDs))
	for i := range processedIDs {
		placeholders[i] = "?"
	}

	updateQuery := fmt.Sprintf("UPDATE %s SET UpdateFlag = 1 WHERE %s IN (%s)",
		config.TargetTable,
		config.PrimaryKeyColumn,
		strings.Join(placeholders, ", "),
	)

	log.Printf("[markSynced] query: %s | args: %v", updateQuery, processedIDs)

	if _, err := tx.Exec(updateQuery, processedIDs...); err != nil {
		return err
	}

	return tx.Commit()
}
func normalizeValue(v any) any {
    switch val := v.(type) {
    case []byte:
        return string(val)
    default:
        return v
    }
}