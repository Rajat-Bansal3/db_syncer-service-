// DBForm.tsx
import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import MappingRow from "./MappingRow.tsx";
import type { Config, FieldMapping } from "../types";

const FIELDS_ENDPOINT =
  "https://login.myofficeguardian.com/v_1_1/test_attendance/get_table_fields";

const PORTS = { mysql: "3306", mssql: "1433" } as const;

interface Props {
  existing: Config | null;
  serviceDir: string;
}

export default function DBForm({ existing, serviceDir }: Props) {
  const [dbType, setDbType] = useState<"mysql" | "mssql">(
    existing?.local_db_type ?? "mssql",
  );
  const [host, setHost] = useState(existing?.host ?? "localhost");
  const [port, setPort] = useState(
    existing?.port ?? PORTS[existing?.local_db_type ?? "mssql"],
  );
  const [dbUser, setDbUser] = useState(existing?.db_user ?? "");
  const [dbPass, setDbPass] = useState(existing?.db_password ?? "");
  const [dbName, setDbName] = useState(existing?.db_name ?? "");
  const [showPass, setShowPass] = useState(false);

  const [table, setTable] = useState(existing?.target_table ?? "");
  const [pkCol, setPkCol] = useState(existing?.primary_key_column ?? "");
  const [pollInterval, setPollInterval] = useState(
    existing?.poll_interval_seconds ?? 60,
  );
  const [authKey, setAuthKey] = useState(existing?.auth_key ?? "");
  const [mappings, setMappings] = useState<FieldMapping[]>(
    existing?.mappings ?? [],
  );

  const [localCols, setLocalCols] = useState<string[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; msg: string } | null>(
    null,
  );
  const [loadingCols, setLoadingCols] = useState(false);
  const [loadingRemote, setLoadingRemote] = useState(false);

  useEffect(() => {
    setPort(PORTS[dbType]);
  }, [dbType]);

  // built only for invoke calls — never stored
  function buildConnStr() {
    if (!host || !port || !dbUser || !dbName) return "";
    if (dbType === "mysql")
      return `mysql://${dbUser}:${dbPass}@${host}:${port}/${dbName}`;
    return `sqlserver://${dbUser}:${dbPass}@${host}:${port}?database=${dbName}`;
  }

  const preview =
    host && port && dbUser && dbName
      ? dbType === "mysql"
        ? `mysql://${dbUser}:****@${host}:${port}/${dbName}`
        : `sqlserver://${dbUser}:****@${host}:${port}?database=${dbName}`
      : "—";

  async function handleFetchColumns() {
    const connStr = buildConnStr();
    if (!connStr || !table) {
      setStatus({
        ok: false,
        msg: "Complete connection fields and table name first.",
      });
      return;
    }
    setLoadingCols(true);
    setStatus(null);
    try {
      const cols = await invoke<string[]>("get_local_columns", {
        dbType,
        host,
        port,
        dbUser,
        dbPassword: dbPass,
        dbName,
        table,
      });
      setLocalCols(cols);
      if (!pkCol && cols.length > 0) setPkCol(cols[0]);
    } catch (e: any) {
      setStatus({ ok: false, msg: `Column fetch failed: ${e}` });
    } finally {
      setLoadingCols(false);
    }
  }

  async function handleFetchRemoteFields() {
    if (!authKey) {
      setStatus({ ok: false, msg: "Auth key required." });
      return;
    }
    setLoadingRemote(true);
    setStatus(null);
    try {
      const fields = await invoke<string[]>("fetch_remote_fields", {
        apiEndpoint: FIELDS_ENDPOINT,
        authKey,
      });
      setMappings(
        fields.map((rf) => ({
          remote_field: rf,
          local_field:
            mappings.find((m) => m.remote_field === rf)?.local_field ?? "",
        })),
      );
    } catch (e: any) {
      setStatus({ ok: false, msg: `Remote field fetch failed: ${e}` });
    } finally {
      setLoadingRemote(false);
    }
  }

  function updateMapping(index: number, localField: string) {
    setMappings((prev) =>
      prev.map((m, i) => (i === index ? { ...m, local_field: localField } : m)),
    );
  }

  async function handleSave() {
    if (!host || !port || !dbUser || !dbName) {
      setStatus({ ok: false, msg: "Connection fields incomplete." });
      return;
    }
    const unmapped = mappings.filter((m) => !m.local_field);
    if (unmapped.length > 0) {
      setStatus({
        ok: false,
        msg: `Unmapped fields: ${unmapped.map((m) => m.remote_field).join(", ")}`,
      });
      return;
    }
    if (!pkCol) {
      setStatus({ ok: false, msg: "Primary key column required." });
      return;
    }

    const config: Config = {
      local_db_type: dbType,
      host,
      port,
      db_user: dbUser,
      db_password: dbPass,
      db_name: dbName,
      target_table: table,
      primary_key_column: pkCol,
      poll_interval_seconds: pollInterval,
      auth_key: authKey,
      mappings,
    };

    try {
      await invoke("save_config", { config, serviceDir });
      setStatus({ ok: true, msg: "config.json saved." });
    } catch (e: any) {
      setStatus({ ok: false, msg: `Save failed: ${e}` });
    }
  }
  async function handleServiceInstallation() {
    try {
      await invoke("install_and_start_service", {
        serviceDir,
        configPath: `${serviceDir}/config.json`,
      });
    } catch (error) {
      setStatus({ ok: false, msg: `error with service installer : ${error}` });
    }
  }

  const input =
    "w-full bg-gray-800/60 rounded-lg px-3 py-2 text-white border border-gray-700/80 focus:outline-none focus:border-blue-500 focus:bg-gray-800 text-sm transition-colors placeholder-gray-600";
  const label = "text-xs font-medium text-gray-400 mb-1.5 block";
  const section =
    "bg-gray-900/80 border border-gray-800 rounded-2xl p-5 space-y-4";

  return (
    <div className='space-y-4'>
      <section className={section}>
        <div className='flex items-center gap-2 mb-1'>
          <span className='w-1.5 h-4 rounded-full bg-blue-500 inline-block' />
          <h2 className='text-sm font-semibold text-white'>Local database</h2>
        </div>

        <div className='grid grid-cols-2 gap-3'>
          <div>
            <label className={label}>DB type</label>
            <select
              className={input}
              value={dbType}
              onChange={(e) => setDbType(e.target.value as "mysql" | "mssql")}
            >
              <option value='mysql'>MySQL</option>
              <option value='mssql'>MSSQL</option>
            </select>
          </div>
          <div>
            <label className={label}>Poll interval (seconds)</label>
            <input
              type='number'
              className={input}
              value={pollInterval}
              onChange={(e) => setPollInterval(Number(e.target.value))}
            />
          </div>
        </div>

        <div className='bg-gray-800/50 rounded-xl p-4 space-y-3 border border-gray-700/50'>
          <p className='text-xs text-gray-500 font-medium uppercase tracking-widest'>
            Connection
          </p>

          <div className='grid grid-cols-3 gap-3'>
            <div className='col-span-2'>
              <label className={label}>Host</label>
              <input
                className={input}
                value={host}
                placeholder='localhost'
                onChange={(e) => setHost(e.target.value)}
              />
            </div>
            <div>
              <label className={label}>Port</label>
              <input
                className={input}
                value={port}
                placeholder={PORTS[dbType]}
                onChange={(e) => setPort(e.target.value)}
              />
            </div>
          </div>

          <div className='grid grid-cols-2 gap-3'>
            <div>
              <label className={label}>Username</label>
              <input
                className={input}
                value={dbUser}
                placeholder='root'
                onChange={(e) => setDbUser(e.target.value)}
              />
            </div>
            <div>
              <label className={label}>Password</label>
              <div className='relative'>
                <input
                  type={showPass ? "text" : "password"}
                  className={input + " pr-16"}
                  value={dbPass}
                  placeholder='••••••••'
                  onChange={(e) => setDbPass(e.target.value)}
                />
                <button
                  type='button'
                  onClick={() => setShowPass((v) => !v)}
                  className='absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-500 hover:text-gray-300 transition-colors px-1'
                >
                  {showPass ? "hide" : "show"}
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className={label}>Database name</label>
            <input
              className={input}
              value={dbName}
              placeholder='mydb'
              onChange={(e) => setDbName(e.target.value)}
            />
          </div>

          <div className='bg-gray-900 rounded-lg px-3 py-2 border border-gray-700/50'>
            <p className='text-xs text-gray-600 mb-0.5'>Preview</p>
            <p className='text-xs font-mono text-gray-300 break-all'>
              {preview}
            </p>
          </div>
        </div>

        <div className='grid grid-cols-2 gap-3'>
          <div>
            <label className={label}>Target table</label>
            <input
              className={input}
              placeholder='attendance'
              value={table}
              onChange={(e) => setTable(e.target.value)}
            />
          </div>
          <div>
            <label className={label}>Primary key column</label>
            <select
              className={input}
              value={pkCol}
              onChange={(e) => setPkCol(e.target.value)}
            >
              <option value=''>— fetch columns first —</option>
              {localCols.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          onClick={handleFetchColumns}
          disabled={loadingCols}
          className='bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-2 rounded-lg text-sm font-medium transition-colors'
        >
          {loadingCols ? "Fetching…" : "Fetch columns"}
        </button>
      </section>

      <section className={section}>
        <div className='flex items-center gap-2 mb-1'>
          <span className='w-1.5 h-4 rounded-full bg-violet-500 inline-block' />
          <h2 className='text-sm font-semibold text-white'>Remote API</h2>
        </div>

        <div>
          <label className={label}>Auth key</label>
          <input
            type='password'
            className={input}
            value={authKey}
            placeholder='••••••••••••••••'
            onChange={(e) => setAuthKey(e.target.value)}
          />
        </div>

        <button
          onClick={handleFetchRemoteFields}
          disabled={loadingRemote}
          className='bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-2 rounded-lg text-sm font-medium transition-colors'
        >
          {loadingRemote ? "Fetching…" : "Fetch remote fields"}
        </button>
      </section>

      {mappings.length > 0 && (
        <section className={section}>
          <div className='flex items-center gap-2 mb-1'>
            <span className='w-1.5 h-4 rounded-full bg-emerald-500 inline-block' />
            <h2 className='text-sm font-semibold text-white'>Field mappings</h2>
            <span className='ml-auto text-xs text-gray-600'>
              {mappings.filter((m) => m.local_field).length} / {mappings.length}{" "}
              mapped
            </span>
          </div>

          <div className='grid grid-cols-2 gap-2 text-xs text-gray-600 px-1'>
            <span>Local column</span>
            <span>Remote field</span>
          </div>

          <div className='space-y-2'>
            {mappings.map((m, i) => (
              <MappingRow
                key={m.remote_field}
                remoteField={m.remote_field}
                localField={m.local_field}
                localCols={localCols}
                onChange={(val) => updateMapping(i, val)}
              />
            ))}
          </div>
        </section>
      )}

      <button
        onClick={handleSave}
        className='w-full bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] px-4 py-3 rounded-2xl font-semibold text-sm transition-all'
      >
        Save configuration
      </button>
      <button onClick={handleServiceInstallation}>install service</button>

      {status && (
        <p
          className={`text-xs text-center py-2 px-4 rounded-lg ${
            status.ok
              ? "bg-emerald-900/40 text-emerald-400 border border-emerald-800/50"
              : "bg-red-900/40 text-red-400 border border-red-800/50"
          }`}
        >
          {status.msg}
        </p>
      )}
    </div>
  );
}
