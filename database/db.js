
const Database = require("better-sqlite3");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");

const databaseDirectory = __dirname;

if (!fs.existsSync(databaseDirectory)) {
  fs.mkdirSync(databaseDirectory, { recursive: true });
}

const db = new Database(
  path.join(databaseDirectory, "incidents.db")
);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// Create incidents table
db.exec(`
  CREATE TABLE IF NOT EXISTS incidents (
    id TEXT PRIMARY KEY,
    service TEXT NOT NULL,
    severity TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL,
    analysis TEXT,
    created_at TEXT NOT NULL
  );
`);

// Save an incident
function createIncident({
  service,
  severity,
  description,
  status,
  analysis
}) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  const statement = db.prepare(`
    INSERT INTO incidents (
      id,
      service,
      severity,
      description,
      status,
      analysis,
      created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  statement.run(
    id,
    service,
    severity,
    description,
    status,
    analysis ? JSON.stringify(analysis) : null,
    createdAt
  );

  return getIncident(id);
}

// Retrieve one incident
function getIncident(id) {
  const row = db.prepare(
    "SELECT * FROM incidents WHERE id = ?"
  ).get(id);

  if (!row) return null;

  return {
    ...row,
    analysis: row.analysis ? JSON.parse(row.analysis) : null
  };
}

// Retrieve incident history
function getAllIncidents() {
  const rows = db.prepare(`
    SELECT * FROM incidents
    ORDER BY created_at DESC
  `).all();

  return rows.map(row => ({
    ...row,
    analysis: row.analysis ? JSON.parse(row.analysis) : null
  }));
}

// Count incidents
function getStatistics() {
  return db.prepare(`
    SELECT
      COUNT(*) AS totalIncidents,
      COALESCE(
        SUM(CASE WHEN status = 'Analyzed' THEN 1 ELSE 0 END),
        0
      ) AS successfulAnalyses
    FROM incidents
  `).get();
}

module.exports = {
  db,
  createIncident,
  getIncident,
  getAllIncidents,
  getStatistics
};
