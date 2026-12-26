use crate::shared::{msg, Asset, Outcome, Project};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub struct Store(Connection);
#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Summary {
    id: String,
    name: String,
    updated: i64,
}

impl Store {
    pub fn open(root: &Path) -> Outcome<Self> {
        let db = Connection::open(root.join("projects.sqlite3")).map_err(msg)?;
        db.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(msg)?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,updated INTEGER NOT NULL,doc TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,path TEXT NOT NULL,digest TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS renders(id TEXT PRIMARY KEY,path TEXT NOT NULL,digest TEXT NOT NULL,project TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS markers(id TEXT PRIMARY KEY,doc TEXT NOT NULL);
 PRAGMA user_version=1;").map_err(msg)?;
        Ok(Self(db))
    }
    pub fn save(&self, p: &Project) -> Outcome<()> {
        let json = serde_json::to_string(p).map_err(msg)?;
        self.0.execute("INSERT INTO projects VALUES (?1,?2,unixepoch(),?3) ON CONFLICT(id) DO UPDATE SET name=excluded.name,updated=excluded.updated,doc=excluded.doc",params![p.id,p.name,json]).map_err(msg)?;
        Ok(())
    }
    pub fn list(&self) -> Outcome<Vec<Summary>> {
        let mut q = self
            .0
            .prepare("SELECT id,name,updated FROM projects ORDER BY updated DESC,rowid DESC")
            .map_err(msg)?;
        let rows = q
            .query_map([], |r| {
                Ok(Summary {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    updated: r.get(2)?,
                })
            })
            .map_err(msg)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(msg)
    }
    pub fn read(&self, id: &str) -> Outcome<Project> {
        let doc: String = self
            .0
            .query_row("SELECT doc FROM projects WHERE id=?1", [id], |r| r.get(0))
            .map_err(msg)?;
        serde_json::from_str(&doc).map_err(msg)
    }
    pub fn link(&self, asset: &Asset, path: &Path, digest: &str) -> Outcome<()> {
        self.0.execute("INSERT INTO media VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET path=excluded.path,digest=excluded.digest",params![asset.id,path.to_str().ok_or("Unsupported filename")?,digest]).map_err(msg)?;
        Ok(())
    }
    pub fn source(&self, id: &str) -> Outcome<(PathBuf, String)> {
        let (p, h): (String, String) = self
            .0
            .query_row("SELECT path,digest FROM media WHERE id=?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(|_| "Relink the missing original before exporting.".to_string())?;
        Ok((PathBuf::from(p), h))
    }
    pub fn marks(&self, id: &str) -> Outcome<Option<String>> {
        self.0
            .query_row("SELECT doc FROM markers WHERE id=?1", [id], |r| r.get(0))
            .optional()
            .map_err(msg)
    }
    pub fn save_marks(&self, id: &str, doc: &str) -> Outcome<()> {
        self.0
            .execute(
                "INSERT OR REPLACE INTO markers VALUES (?1,?2)",
                params![id, doc],
            )
            .map_err(msg)?;
        Ok(())
    }
}
impl Store {
    pub fn receipt(&self, id: &str) -> Outcome<(String, String)> {
        self.0
            .query_row("SELECT path,digest FROM renders WHERE id=?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(msg)
    }
    pub fn finish(&self, id: &str, path: &str, digest: &str, project: &str) -> Outcome<()> {
        self.0
            .execute(
                "INSERT INTO renders VALUES (?1,?2,?3,?4)",
                params![id, path, digest, project],
            )
            .map_err(msg)?;
        Ok(())
    }
    pub fn renders(&self, project: &str) -> Outcome<Vec<(String, String)>> {
        let mut q = self
            .0
            .prepare("SELECT id,path FROM renders WHERE project=?1 ORDER BY rowid DESC LIMIT 20")
            .map_err(msg)?;
        let rows = q
            .query_map([project], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(msg)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(msg)
    }
}
