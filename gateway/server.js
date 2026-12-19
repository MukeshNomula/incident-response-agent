
require("dotenv").config({
  path: require("path").join(__dirname, ".env")
});

const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const {
  db,
  createIncident,
  getIncident,
  getAllIncidents,
  getIncidentStatusHistory,
  updateIncidentStatus,
  getStatistics,
  createUser,
  getUserByEmail,
  getUserById
} = require("../database/db");

const app = express();

const PORT = Number(process.env.PORT) || 3003;
const AI_SERVICE_URL =
  process.env.AI_SERVICE_URL || "http://127.0.0.1:8765";

const HINDSIGHT_SECRET = process.env.HINDSIGHT_SYNC_SECRET;
const SYNC_INTERVAL = 5000;

let workerRunning = false;

if (
  !process.env.JWT_SECRET ||
  !/^[a-f0-9]{96}$/i.test(process.env.JWT_SECRET)
) {
  throw new Error("A valid 96-character JWT_SECRET is required.");
}

app.use(cors());
app.use(express.json({ limit: "1mb" }));

// AUTHENTICATION

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;

  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({
      error: "Authentication required."
    });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = getUserById(payload.sub);

    if (!user) {
      return res.status(401).json({
        error: "User account no longer exists."
      });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({
      error: "Invalid or expired authentication token."
    });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        error: "Permission denied."
      });
    }

    next();
  };
}

const authorizedUsers = [
  authenticateToken,
  requireRole("Admin", "Engineer")
];

// BASIC ROUTES

app.get("/", (req, res) => {
  res.json({
    message: "Incident Response Gateway is running!",
    database: "connected",
    aiService: AI_SERVICE_URL
  });
});

app.get("/api/health", async (req, res) => {
  try {
    const response = await fetch(`${AI_SERVICE_URL}/health`, {
      signal: AbortSignal.timeout(5000)
    });

    const data = await response.json();

    res.status(response.ok ? 200 : 503).json({
      gateway: "healthy",
      database: "connected",
      aiService: data,
      hindsightWorker: "enabled"
    });
  } catch (error) {
    res.status(503).json({
      gateway: "healthy",
      database: "connected",
      aiService: "unavailable",
      error: error.message
    });
  }
});

// AUTHENTICATION ROUTES

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body || {};

  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password
  ) {
    return res.status(400).json({
      error: "Email and password are required."
    });
  }

  try {
    const user = getUserByEmail(email);

    if (!user) {
      return res.status(401).json({
        error: "Invalid email or password."
      });
    }

    const matches = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!matches) {
      return res.status(401).json({
        error: "Invalid email or password."
      });
    }

    const token = jwt.sign(
      { role: user.role },
      process.env.JWT_SECRET,
      {
        subject: user.id,
        expiresIn: process.env.JWT_EXPIRES_IN || "8h"
      }
    );

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });
  } catch (error) {
    console.error("Login error:", error.message);

    res.status(500).json({
      error: "Unable to log in."
    });
  }
});

app.get("/api/auth/me", authenticateToken, (req, res) => {
  res.json({ user: req.user });
});

// ENGINEER REGISTRATION

app.post(
  "/api/auth/register",
  authenticateToken,
  requireRole("Admin"),
  async (req, res) => {
    const { name, email, password } = req.body || {};

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !name.trim() ||
      !email.trim() ||
      password.length < 12 ||
      password.length > 128
    ) {
      return res.status(400).json({
        error: "Valid name, email and password are required."
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({
        error: "Invalid email address."
      });
    }

    try {
      const passwordHash = await bcrypt.hash(password, 12);

      const user = createUser({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        passwordHash,
        role: "Engineer"
      });

      res.status(201).json({
        success: true,
        message: "Engineer account created.",
        user
      });
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
        return res.status(409).json({
          error: "Email already registered."
        });
      }

      res.status(500).json({
        error: "Unable to create engineer account."
      });
    }
  }
);

// AI INCIDENT ANALYSIS

app.post(
  "/api/analyze",
  ...authorizedUsers,
  async (req, res) => {
    const { incident, service, severity } = req.body || {};

    if (
      typeof incident !== "string" ||
      !incident.trim() ||
      typeof service !== "string" ||
      !service.trim() ||
      typeof severity !== "string" ||
      !severity.trim()
    ) {
      return res.status(400).json({
        error: "Incident, service and severity are required."
      });
    }

    try {
      const response = await fetch(`${AI_SERVICE_URL}/analyze`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          incident: incident.trim(),
          service: service.trim(),
          severity: severity.trim()
        }),
        signal: AbortSignal.timeout(60000)
      });

      const data = await response.json();

      const saved = createIncident({
        service: service.trim(),
        severity: severity.trim(),
        description: incident.trim(),
        status: response.ok ? "Analyzed" : "Failed",
        analysis: data
      });

      return res.status(response.status).json({
        ...data,
        incidentId: saved.id,
        database_status: "saved"
      });
    } catch (error) {
      console.error("Analysis error:", error.message);

      return res.status(503).json({
        error: "AI service unavailable."
      });
    }
  }
);

// INCIDENT LIST

app.get("/api/incidents", ...authorizedUsers, (req, res) => {
  try {
    const incidents = getAllIncidents();

    res.json({
      total: incidents.length,
      incidents
    });
  } catch (error) {
    res.status(500).json({
      error: "Unable to retrieve incidents."
    });
  }
});

// STATISTICS

app.get("/api/incidents/stats", ...authorizedUsers, (req, res) => {
  try {
    res.json(getStatistics());
  } catch (error) {
    res.status(500).json({
      error: "Unable to retrieve statistics."
    });
  }
});

// INCIDENT HISTORY

app.get(
  "/api/incidents/:id/history",
  ...authorizedUsers,
  (req, res) => {
    try {
      const incident = getIncident(req.params.id);

      if (!incident) {
        return res.status(404).json({
          error: "Incident not found."
        });
      }

      res.json({
        incidentId: req.params.id,
        history: getIncidentStatusHistory(req.params.id)
      });
    } catch (error) {
      res.status(500).json({
        error: "Unable to retrieve incident history."
      });
    }
  }
);

// INCIDENT STATUS + OUTBOX

app.patch(
  "/api/incidents/:id/status",
  ...authorizedUsers,
  (req, res) => {
    const { status, note } = req.body || {};

    const validStatuses = [
      "Investigating",
      "Mitigation in progress",
      "Resolved",
      "Engineer verified"
    ];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        error: "Invalid status.",
        allowedStatuses: validStatuses
      });
    }

    if (
      note !== undefined &&
      (typeof note !== "string" || !note.trim())
    ) {
      return res.status(400).json({
        error: "Invalid note."
      });
    }

    if (
      status === "Engineer verified" &&
      req.user.role !== "Engineer"
    ) {
      return res.status(403).json({
        error: "Only an Engineer can verify an incident."
      });
    }

    if (
      status === "Engineer verified" &&
      (typeof note !== "string" || !note.trim())
    ) {
      return res.status(400).json({
        error: "Engineer verification note is required."
      });
    }

    try {
      const result = db.transaction(() => {
        const updated = updateIncidentStatus({
          incidentId: req.params.id,
          newStatus: status,
          actor: req.user.name,
          note: typeof note === "string" ? note.trim() : null
        });

        let hindsightSync = null;

        if (status === "Engineer verified") {
          const now = new Date().toISOString();

          const payload = {
            incidentId: updated.id,
            service: updated.service,
            severity: updated.severity,
            description: updated.description,
            analysis: updated.analysis,
            verified: true,
            verifiedBy: req.user.name,
            verificationNote: note.trim(),
            verifiedAt: now
          };

          const outboxId = crypto.randomUUID();

          db.prepare(`
            INSERT OR IGNORE INTO hindsight_outbox (
              id,
              incident_id,
              payload,
              status,
              attempts,
              created_at,
              updated_at
            )
            VALUES (?, ?, ?, 'pending', 0, ?, ?)
          `).run(
            outboxId,
            updated.id,
            JSON.stringify(payload),
            now,
            now
          );

          const queued = db.prepare(`
            SELECT id, status
            FROM hindsight_outbox
            WHERE incident_id = ?
          `).get(updated.id);

          hindsightSync = queued || {
            status: "not_queued"
          };
        }

        return {
          incident: updated,
          hindsightSync
        };
      })();

      res.json({
        success: true,
        message: "Incident status updated.",
        incident: result.incident,
        hindsight_sync: result.hindsightSync
      });
    } catch (error) {
      if (error.message === "INCIDENT_NOT_FOUND") {
        return res.status(404).json({
          error: "Incident not found."
        });
      }

      if (error.message === "INVALID_STATUS_TRANSITION") {
        return res.status(409).json({
          error: "Invalid status transition."
        });
      }

      if (error.message === "ENGINEER_VERIFICATION_REQUIRED") {
        return res.status(400).json({
          error: "Engineer verification note required."
        });
      }

      console.error("Status update error:", error.message);

      res.status(500).json({
        error: "Unable to update incident status."
      });
    }
  }
);

// SINGLE INCIDENT

app.get(
  "/api/incidents/:id",
  ...authorizedUsers,
  (req, res) => {
    try {
      const incident = getIncident(req.params.id);

      if (!incident) {
        return res.status(404).json({
          error: "Incident not found."
        });
      }

      res.json(incident);
    } catch (error) {
      res.status(500).json({
        error: "Unable to retrieve incident."
      });
    }
  }
);

// HINDSIGHT RECOVERY
// Queue previously verified incidents missing from the outbox.

function recoverVerifiedIncidents() {
  const verified = db.prepare(`
    SELECT i.*
    FROM incidents i
    WHERE i.status = 'Engineer verified'
    AND NOT EXISTS (
      SELECT 1
      FROM hindsight_outbox o
      WHERE o.incident_id = i.id
    )
  `).all();

  const insert = db.prepare(`
    INSERT OR IGNORE INTO hindsight_outbox (
      id,
      incident_id,
      payload,
      status,
      attempts,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, 'pending', 0, ?, ?)
  `);

  const transaction = db.transaction(() => {
    for (const incident of verified) {
      const now = new Date().toISOString();

      let analysis = incident.analysis;

      if (typeof analysis === "string") {
        try {
          analysis = JSON.parse(analysis);
        } catch {
          // Preserve the original analysis if it is not JSON.
        }
      }

      const payload = {
        incidentId: incident.id,
        service: incident.service,
        severity: incident.severity,
        description: incident.description,
        analysis,
        verified: true,
        verifiedBy: "Previously verified Engineer",
        verificationNote: "Recovered previously verified development incident.",
        verifiedAt: now
      };

      insert.run(
        crypto.randomUUID(),
        incident.id,
        JSON.stringify(payload),
        now,
        now
      );
    }
  });

  transaction();

  console.log(`Recovered ${verified.length} verified incident(s).`);
}

// HINDSIGHT WORKER

async function processHindsightOutbox() {
  if (!HINDSIGHT_SECRET) {
    console.error("HINDSIGHT_SYNC_SECRET is missing.");
    return;
  }

  if (workerRunning) return;

  workerRunning = true;

  try {
    const pending = db.prepare(`
      SELECT id, incident_id, payload
      FROM hindsight_outbox
      WHERE status = 'pending'
      ORDER BY created_at ASC
      LIMIT 5
    `).all();

    for (const item of pending) {
      try {
        const payload = JSON.parse(item.payload);

        // Stable ID is reused for retry attempts.
        payload.operationId = item.id;

        const headers = {
          "Content-Type": "application/json",
          "X-Internal-API-Key": HINDSIGHT_SECRET
        };

        const response = await fetch(
          `${AI_SERVICE_URL}/resolve`,
          {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15000)
          }
        );

        if (!response.ok) {
          throw new Error(
            `Resolve request failed: HTTP ${response.status}`
          );
        }

        let result = await response.json();

        const operationId =
          result.operation_id ||
          result.operationId ||
          item.id;

        let completed =
          String(result.status || "").toLowerCase() === "completed";

        // Check actual async operation completion.
        for (
          let attempt = 0;
          attempt < 12 && !completed;
          attempt++
        ) {
          await new Promise(resolve =>
            setTimeout(resolve, 2000)
          );

          const statusResponse = await fetch(
            `${AI_SERVICE_URL}/resolve/status/${encodeURIComponent(operationId)}`,
            {
              headers,
              signal: AbortSignal.timeout(10000)
            }
          );

          if (!statusResponse.ok) {
            throw new Error(
              `Status request failed: HTTP ${statusResponse.status}`
            );
          }

          result = await statusResponse.json();

          const operationStatus =
            String(result.status || "").toLowerCase();

          if (operationStatus === "completed") {
            completed = true;
            break;
          }

          if (
            operationStatus === "failed" ||
            operationStatus === "cancelled"
          ) {
            throw new Error(
              result.error_message || operationStatus
            );
          }
        }

        if (!completed) {
          throw new Error(
            "Operation not completed yet; retry scheduled."
          );
        }

        db.prepare(`
          UPDATE hindsight_outbox
          SET status = 'synced',
              attempts = attempts + 1,
              last_error = NULL,
              updated_at = ?
          WHERE id = ?
        `).run(
          new Date().toISOString(),
          item.id
        );

        console.log(
          `Hindsight sync completed: ${item.incident_id}`
        );

      } catch (error) {
        db.prepare(`
          UPDATE hindsight_outbox
          SET attempts = attempts + 1,
              last_error = ?,
              updated_at = ?
          WHERE id = ?
        `).run(
          String(error.message).slice(0, 1000),
          new Date().toISOString(),
          item.id
        );

        console.error(
          `Hindsight sync pending: ${item.incident_id}`,
          error.message
        );
      }
    }
  } catch (error) {
    console.error("Hindsight worker error:", error.message);
  } finally {
    workerRunning = false;
  }
}

// START SERVER

try {
  recoverVerifiedIncidents();
} catch (error) {
  console.error("Hindsight recovery error:", error.message);
}

setInterval(() => {
  processHindsightOutbox();
}, SYNC_INTERVAL);

app.listen(PORT, () => {
  console.log(`Gateway running at http://localhost:${PORT}`);
  console.log("SQLite database connected.");
  console.log("Authentication routes enabled.");
  console.log("Incident endpoints protected.");
  console.log("Hindsight recovery and worker enabled.");
});
