package main

import (
	"database/sql"
	dbsyn "db_syncer/sync"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fsnotify/fsnotify"
	_ "github.com/go-sql-driver/mysql"
	"github.com/kardianos/service"
	_ "github.com/microsoft/go-mssqldb"
)

type program struct {
	configPath	  string
	exit          chan struct{}
	currentConfig atomic.Pointer[dbsyn.Config]
	poolMu        sync.Mutex
	pool          *sql.DB
	poolDBType    string
	poolConnStr   string
}


func (p *program) Start(s service.Service) error {
	p.exit = make(chan struct{})


	initialConfig, err := loadConfig(p.configPath)
	if err != nil {
		log.Printf("[ERROR] Initial config read failure: %v. Using defaults.", err)
		initialConfig = &dbsyn.Config{PollIntervalSeconds: 30}
	}
	p.currentConfig.Store(initialConfig)

	if err := p.ensurePool(initialConfig); err != nil {
		log.Printf("[ERROR] Initial DB pool open failed: %v", err)
	}

	go p.watchConfig(p.configPath)
	go p.run()
	return nil
}
func (p *program) watchConfig(configPath string) {
	watcher, err := fsnotify.NewWatcher()
    
	if err != nil {
		log.Printf("[ERROR] Failed to start file watcher: %v", err)
		return
	}
	defer watcher.Close()

    configDir := filepath.Dir(configPath)
	err = watcher.Add(configDir)
    if err != nil {
		log.Printf("[ERROR] Failed to watch config directory: %v", err)
		return
	}
    for {
		select {
		case <-p.exit:
			return
		case event, ok := <-watcher.Events:
			if !ok {
				return
			}
			if event.Name == configPath && (event.Has(fsnotify.Write) || event.Has(fsnotify.Create)) {
				log.Println("[INFO] config.json change detected. Reloading...")
				
				time.Sleep(100 * time.Millisecond) 

				newConfig, err := loadConfig(configPath)
				if err != nil {
					log.Printf("[ERROR] Reloading config failed: %v. Retaining older setup.", err)
					continue
				}

				p.currentConfig.Store(newConfig)
				log.Println("[INFO] Configuration hot-swapped successfully.")
			}
		case err, ok := <-watcher.Errors:
			if !ok {
				return
			}
			log.Printf("[ERROR] Watcher error: %v", err)
		}
	}
}
func (p *program) ensurePool(config *dbsyn.Config) error {
	conString := config.BuildConnString()
	dbType := strings.ToLower(config.LocalDBType)
	if dbType != "mysql" && dbType != "mssql" {
		return fmt.Errorf("invalid db type: %s", config.LocalDBType)
	}

	if p.pool != nil && dbType == p.poolDBType && conString == p.poolConnStr {
		return nil
	}
	log.Printf("constring : %s" , conString)

	newPool, err := sql.Open(dbType, conString)
	if err != nil {
		return err
	}
	if err := newPool.Ping(); err != nil {
		newPool.Close()
		return err
	}

	old := p.pool
	p.pool = newPool
	p.poolDBType = dbType
	p.poolConnStr = conString

	if old != nil {
		old.Close()
	}
	return nil
}
func (p *program) run() {
	log.Println("[INFO] Synchronization Service Started.")
	for {
		config := p.currentConfig.Load()

		if p.pool == nil {
			log.Println("[SYNC ERROR] no active DB pool, skipping cycle")
		} else if err := dbsyn.Execute(config, p.pool); err != nil {
			log.Printf("[SYNC ERROR] %v", err)
		}

		interval := time.Duration(config.PollIntervalSeconds) * time.Second
		if interval <= 0 {
			interval = 30 * time.Second
		}
		timer := time.NewTimer(interval)

		select {
		case <-p.exit:
			timer.Stop()
			log.Println("[INFO] Service Stopped.")
			return
		case <-timer.C:
		}
	}
}

func (p *program) Stop(s service.Service) error {
	close(p.exit)
	if p.pool != nil {
		p.pool.Close()
	}
	return nil
}

func loadConfig(path string) (*dbsyn.Config, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()

	var config dbsyn.Config
	if err := json.NewDecoder(file).Decode(&config); err != nil {
		return nil, err
	}
	return &config, nil
}

func main() {

	configFlag := flag.String("config", "", "Path to config file")
	actionFlag := flag.String("action", "", "Service action: install, uninstall, start, stop, restart")
	flag.Parse()
	prg := &program{
		configPath: *configFlag,
	}
	svcConfig := &service.Config{
		Name:        "DBSyncService",
		DisplayName: "Database Background Sync Engine",
		Description: "Polls local data environments and pushes to remote MSQL clouds.",
		Arguments:   []string{"--config", *configFlag},
		Option: service.KeyValue{
			"StartType": "automatic",
			"DelayedAutoStart": true,
			"OnFailureDelaySec": 5,
		},
	}
	s, err := service.New(prg, svcConfig)
	if err != nil {
		log.Fatal(err)
	}
	if *actionFlag != "" {
		err = service.Control(s, *actionFlag)
		if err != nil {
			log.Fatalf("Service action failed (%s): %v", *actionFlag, err)
		}
		return
	}
	if flag.NArg() > 0 {
		action := flag.Arg(0)
		if action == "install" || action == "uninstall" || action == "start" || action == "stop" || action == "restart" {
			err = service.Control(s, action)
			if err != nil {
				log.Fatalf("Service action failed (%s): %v", action, err)
			}
			return
		}
	}

	if err = s.Run(); err != nil {
		log.Fatal(err)
	}
}
