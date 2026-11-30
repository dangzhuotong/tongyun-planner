use serde::Deserialize;
use serde_json::Value;
use tauri::State;
use tauri_plugin_sql::{DbInstances, DbPool};

#[derive(Deserialize)]
pub(crate) struct Statement {
    sql: String,
    values: Vec<Value>,
}

static WRITE_BATCH_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(crate) fn is_nested_transaction(error: &str) -> bool {
    error.contains("cannot start a transaction within a transaction")
}

#[tauri::command]
pub(crate) async fn planner_sqlite_write_batch(
    instances: State<'_, DbInstances>,
    statements: Vec<Statement>,
) -> Result<(), String> {
    let _guard = WRITE_BATCH_LOCK.lock().await;
    let pool = {
        let instances = instances.0.read().await;
        match instances.get("sqlite:tongyun_planner.db") {
            Some(DbPool::Sqlite(pool)) => pool.clone(),
            _ => return Err("Planner SQLite is unavailable".into()),
        }
    };
    write_batch(&pool, statements).await
}

async fn begin_immediate(
    pool: &sqlx::SqlitePool,
) -> Result<sqlx::Transaction<'_, sqlx::Sqlite>, String> {
    match pool.begin_with("BEGIN IMMEDIATE").await {
        Ok(tx) => Ok(tx),
        Err(error) if is_nested_transaction(&error.to_string()) => {
            // 上一条事务若被丢弃，sqlx 会把 ROLLBACK 留到这条连接的下一次使用。
            // 这时直接 BEGIN 会撞上「不能在事务里再开事务」。先清掉再试一次。
            if let Ok(mut conn) = pool.acquire().await {
                let _ = sqlx::query("ROLLBACK").execute(&mut *conn).await;
            }
            pool.begin_with("BEGIN IMMEDIATE")
                .await
                .map_err(|error| error.to_string())
        }
        Err(error) => Err(error.to_string()),
    }
}

async fn write_batch(pool: &sqlx::SqlitePool, statements: Vec<Statement>) -> Result<(), String> {
    let mut tx = begin_immediate(pool).await?;
    for statement in statements {
        let kind = statement.sql.split_whitespace().next().unwrap_or_default();
        if !["INSERT", "UPDATE", "DELETE"].contains(&kind) || statement.sql.contains(';') {
            return Err("Unsupported Planner batch statement".into());
        }
        let mut query = sqlx::query(&statement.sql);
        for value in statement.values {
            query = match value {
                Value::Null => query.bind(None::<String>),
                Value::String(value) => query.bind(value),
                Value::Bool(value) => query.bind(value),
                Value::Number(value) => match value.as_i64() {
                    Some(number) => query.bind(number),
                    None => query.bind(value.as_f64()),
                },
                _ => return Err("Unsupported Planner batch parameter".into()),
            };
        }
        query
            .execute(&mut *tx)
            .await
            .map_err(|error| error.to_string())?;
    }
    tx.commit().await.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_batch_rolls_back_earlier_writes() {
        tauri::async_runtime::block_on(async {
            let pool = sqlx::sqlite::SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .unwrap();
            sqlx::query("CREATE TABLE sample (id INTEGER PRIMARY KEY)")
                .execute(&pool)
                .await
                .unwrap();
            let insert = || Statement {
                sql: "INSERT INTO sample VALUES ($1)".into(),
                values: vec![1.into()],
            };
            assert!(write_batch(&pool, vec![insert(), insert()]).await.is_err());
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM sample")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(count, 0);
            write_batch(&pool, vec![insert()]).await.unwrap();
        });
    }

    #[test]
    fn recognizes_the_nested_transaction_error_from_startup_logs() {
        assert!(is_nested_transaction(
            "error returned from database: (code: 1) cannot start a transaction within a transaction"
        ));
        assert!(!is_nested_transaction("database is locked"));
    }

    #[test]
    fn next_batch_runs_after_a_transaction_was_dropped() {
        tauri::async_runtime::block_on(async {
            let pool = sqlx::sqlite::SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .unwrap();
            sqlx::query("CREATE TABLE sample (id INTEGER PRIMARY KEY)")
                .execute(&pool)
                .await
                .unwrap();
            {
                let tx = pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
                drop(tx);
            }
            let insert = || Statement {
                sql: "INSERT INTO sample VALUES ($1)".into(),
                values: vec![1.into()],
            };
            write_batch(&pool, vec![insert()])
                .await
                .expect("batch after dropped transaction");
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM sample")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(count, 1);
        });
    }
}
