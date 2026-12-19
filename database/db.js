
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

  CREATE TABLE IF NOT EXISTS incident_status_history (
    id TEXT PRIMARY KEY,
    incident_id TEXT NOT NULL,
    from_status TEXT,
    to_status TEXT NOT NULL,
    actor TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (incident_id)
      REFERENCES incidents(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('Admin', 'Engineer')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS hindsight_outbox (
    id TEXT PRIMARY KEY,
    incident_id TEXT NOT NULL UNIQUE,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending', 'synced')),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (incident_id)
      REFERENCES incidents(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_hindsight_outbox_status
  ON hindsight_outbox(status, created_at);

  CREATE INDEX IF NOT EXISTS idx_incidents_created_at
  ON incidents(created_at);

  CREATE INDEX IF NOT EXISTS idx_status_history_incident
  ON incident_status_history(incident_id, created_at);
`);

function createIncident({
  service,
  severity,
  description,
  status,
  analysis
}) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  const save = db.transaction(() => {
    db.prepare(`
      INSERT INTO incidents (
        id, service, severity, description,
        status, analysis, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      service,
      severity,
      description,
      status,
      analysis ? JSON.stringify(analysis) : null,
      createdAt
    );

    db.prepare(`
      INSERT INTO incident_status_history (
        id, incident_id, from_status, to_status,
        actor, note, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      id,
      null,
      status,
      "system",
      "Incident created and analyzed.",
      createdAt
    );
  });

  save();
  return getIncident(id);
}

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

function getAllIncidents() {
  return db.prepare(`
    SELECT * FROM incidents ORDER BY created_at DESC
  `).all().map(row => ({
    ...row,
    analysis: row.analysis ? JSON.parse(row.analysis) : null
  }));
}

function getIncidentStatusHistory(incidentId) {
  return db.prepare(`
    SELECT id, from_status, to_status, actor, note, created_at
    FROM incident_status_history
    WHERE incident_id = ?
    ORDER BY created_at ASC
  `).all(incidentId);
}

const allowedTransitions = {
  "Analyzed": ["Investigating"],
  "Detected": ["Investigating"],
  "Investigating": ["Mitigation in progress"],
  "Mitigation in progress": ["Resolved"],
  "Resolved": ["Engineer verified"]
};

function updateIncidentStatus({
  incidentId,
  newStatus,
  actor,
  note
}) {
  const update = db.transaction(() => {
    const incident = getIncident(incidentId);

    if (!incident) {
      throw new Error("INCIDENT_NOT_FOUND");
    }

    const allowed = allowedTransitions[incident.status] || [];

    if (!allowed.includes(newStatus)) {
      throw new Error("INVALID_STATUS_TRANSITION");
    }

    if (
      newStatus === "Engineer verified" &&
      (!actor || actor === "system" || !note)
    ) {
      throw new Error("ENGINEER_VERIFICATION_REQUIRED");
    }

    const now = new Date().toISOString();

    db.prepare(`
      UPDATE incidents SET status = ? WHERE id = ?
    `).run(newStatus, incidentId);

    db.prepare(`
      INSERT INTO incident_status_history (
        id, incident_id, from_status, to_status,
        actor, note, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      incidentId,
      incident.status,
      newStatus,
      actor || "system",
      note || null,
      now
    );

    return getIncident(incidentId);
  });

  return update();
}

function getStatistics() {
  return db.prepare(`
    SELECT
      COUNT(*) AS totalIncidents,
      COALESCE(
        SUM(CASE WHEN analysis IS NOT NULL THEN 1 ELSE 0 END),
        0
      ) AS successfulAnalyses
    FROM incidents
  `).get();
}

// USER ACCOUNT FUNCTIONS

function createUser({ name, email, passwordHash, role }) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (
      id, name, email, password_hash, role, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    id,
    name.trim(),
    email.trim().toLowerCase(),
    passwordHash,
    role,
    createdAt
  );

  return getUserById(id);
}

function getUserByEmail(email) {
  return db.prepare(`
    SELECT id, name, email, password_hash, role, created_at
    FROM users WHERE email = ?
  `).get(email.trim().toLowerCase()) || null;
}

function getUserById(id) {
  return db.prepare(`
    SELECT id, name, email, role, created_at
    FROM users WHERE id = ?
  `).get(id) || null;
}

function countUsers() {
  return db.prepare(
    "SELECT COUNT(*) AS total FROM users"
  ).get().total;
}

module.exports = {
  db,
  createIncident,
  getIncident,
  getAllIncidents,
  getIncidentStatusHistory,
  updateIncidentStatus,
  getStatistics,
  createUser,
  getUserByEmail,
  getUserById,
  countUsers
};
