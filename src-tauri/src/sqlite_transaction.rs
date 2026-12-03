use serde::Deserialize;
use serde_json::Value;
use sqlx::Connection;
use tauri::State;
use tauri_plugin_sql::{DbInstances, DbPool};
use tokio::sync::Mutex;

#[derive(Deserialize)]
pub(crate) struct Statement {
    sql: String,
    values: Vec<Value>,
}

/// One batch at a time. Main and widget both flush the task tables at startup,
/// and SQLite only allows one writer.
static BATCH_WRITE: Mutex<()> = Mutex::const_new(());

#[tauri::command]
pub(crate) async fn planner_sqlite_write_batch(
    instances: State<'_, DbInstances>,
    statements: Vec<Statement>,
) -> Result<(), String> {
    let pool = {
        let instances = instances.0.read().await;
        match instances.get("sqlite:tongyun_planner.db") {
            Some(DbPool::Sqlite(pool)) => pool.clone(),
            _ => return Err("Planner SQLite is unavailable".into()),
        }
    };
    write_batch(&pool, statements).await
}

fn validate(statements: &[Statement]) -> Result<(), String> {
    for statement in statements {
        let kind = statement.sql.split_whitespace().next().unwrap_or_default();
        if !["INSERT", "UPDATE", "DELETE"].contains(&kind) || statement.sql.contains(';') {
            return Err("Unsupported Planner batch statement".into());
        }
    }
    Ok(())
}

fn is_stale_transaction(message: &str) -> bool {
    message.contains("cannot start a transaction within a transaction")
        || message.contains("non-zero transaction depth")
        || message.contains("unexpected connection status")
}

/// A connection can come back from the pool while SQLite is still inside a
/// transaction that sqlx did not start through its transaction API. The next
/// `BEGIN IMMEDIATE` then fails with "cannot start a transaction within a
/// transaction". `ROLLBACK` is a no-op when nothing is open.
async fn clear_untracked_transaction(conn: &mut sqlx::SqliteConnection) -> Result<(), String> {
    match sqlx::query("ROLLBACK").execute(&mut *conn).await {
        Ok(_) => Ok(()),
        Err(error) => {
            let message = error.to_string();
            if message.contains("no transaction is active") {
                Ok(())
            } else {
                Err(message)
            }
        }
    }
}

async fn execute_statement(
    conn: &mut sqlx::SqliteConnection,
    statement: &Statement,
) -> Result<(), String> {
    let mut query = sqlx::query(&statement.sql);
    for value in &statement.values {
        query = match value {
            Value::Null => query.bind(None::<String>),
            Value::String(value) => query.bind(value.clone()),
            Value::Bool(value) => query.bind(*value),
            Value::Number(value) => match value.as_i64() {
                Some(number) => query.bind(number),
                None => query.bind(value.as_f64()),
            },
            _ => return Err("Unsupported Planner batch parameter".into()),
        };
    }
    query
        .execute(&mut *conn)
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

async fn run_batch(
    conn: &mut sqlx::pool::PoolConnection<sqlx::Sqlite>,
    statements: &[Statement],
) -> Result<(), String> {
    clear_untracked_transaction(&mut *conn).await?;
    let mut tx = conn
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(|error| error.to_string())?;
    for statement in statements {
        if let Err(error) = execute_statement(&mut tx, statement).await {
            let _ = tx.rollback().await;
            return Err(error);
        }
    }
    tx.commit().await.map_err(|error| error.to_string())
}

async fn write_batch(pool: &sqlx::SqlitePool, statements: Vec<Statement>) -> Result<(), String> {
    if statements.is_empty() {
        return Ok(());
    }
    validate(&statements)?;
    let _lock = BATCH_WRITE.lock().await;
    let mut conn = pool.acquire().await.map_err(|error| error.to_string())?;
    match run_batch(&mut conn, &statements).await {
        Ok(()) => Ok(()),
        Err(message) if is_stale_transaction(&message) => {
            // Closing the connection aborts the leaked transaction. Returning it
            // to the pool would make the next batch fail the same way.
            drop(conn.detach());
            let mut conn = pool.acquire().await.map_err(|error| error.to_string())?;
            run_batch(&mut conn, &statements).await
        }
        Err(message) => Err(message),
    }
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
    fn leaked_begin_does_not_reject_the_next_batch() {
        tauri::async_runtime::block_on(async {
            let pool = sqlx::sqlite::SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .unwrap();
            sqlx::query("CREATE TABLE sample (id INTEGER PRIMARY KEY, name TEXT)")
                .execute(&pool)
                .await
                .unwrap();
            {
                let mut conn = pool.acquire().await.unwrap();
                // Same state as a pooled connection returned while SQLite is
                // still inside a transaction sqlx is not tracking.
                sqlx::query("BEGIN").execute(&mut *conn).await.unwrap();
            }
            {
                let mut conn = pool.acquire().await.unwrap();
                let error = conn.begin_with("BEGIN IMMEDIATE").await.unwrap_err();
                assert!(
                    error
                        .to_string()
                        .contains("cannot start a transaction within a transaction"),
                    "{error}"
                );
            }

            let insert = |id: i64, name: &str| Statement {
                sql: "INSERT INTO sample VALUES ($1, $2)".into(),
                values: vec![id.into(), Value::String(name.to_owned())],
            };
            write_batch(&pool, vec![insert(1, "kept")]).await.unwrap();
            write_batch(&pool, vec![insert(2, "next")]).await.unwrap();
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM sample")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(count, 2);
        });
    }
}
