export interface FieldMapping {
  local_field: string;
  remote_field: string;
}

export interface Config {
  local_db_type: "mysql" | "mssql";
  target_table: string;
  primary_key_column: string;
  poll_interval_seconds: number;
  auth_key: string;
  mappings: FieldMapping[];
  host: string;
  port: string;
  db_user: string;
  db_password: string;
  db_name: string;
}
