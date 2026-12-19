
require("dotenv").config({
  path: require("path").join(__dirname, ".env")
});

const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

const {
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
const PORT = Number(process.env.PORT) || 3001;
const AI_SERVICE_URL = "http://127.0.0.1:8001";

if (
  !process.env.JWT_SECRET ||
  !/^[a-f0-9]{96}$/i.test(process.env.JWT_SECRET)
) {
  throw new Error("A valid 96-character JWT_SECRET is required.");
}

app.use(cors());
app.use(express.json({ limit: "1mb" }));

// AUTHENTICATION MIDDLEWARE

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
  } catch (error) {
    return res.status(401).json({
      error: "Invalid or expired authentication token."
    });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        error: "You do not have permission to perform this action."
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
    database: "connected"
  });
});

app.get("/api/health", async (req, res) => {
  try {
    const response = await fetch(`${AI_SERVICE_URL}/health`);
    const data = await response.json();

    res.status(response.ok ? 200 : 503).json({
      gateway: "healthy",
      database: "connected",
      aiService: data
    });
  } catch (error) {
    res.status(503).json({
      gateway: "healthy",
      database: "connected",
      aiService: "unavailable"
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

    const passwordMatches = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordMatches) {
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
  res.json({
    user: req.user
  });
});

// ADMIN-ONLY ENGINEER REGISTRATION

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
        error: "Name, valid email and password of 12-128 characters are required."
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({
        error: "A valid email address is required."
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

      return res.status(201).json({
        success: true,
        message: "Engineer account created.",
        user
      });
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
        return res.status(409).json({
          error: "An account with this email already exists."
        });
      }

      console.error("Registration error:", error.message);

      return res.status(500).json({
        error: "Unable to create engineer account."
      });
    }
  }
);

// INCIDENT ANALYSIS

app.post(
  "/api/analyze",
  ...authorizedUsers,
  async (req, res) => {
    const { incident, service, severity } = req.body || {};

    if (
      typeof incident !== "string" || !incident.trim() ||
      typeof service !== "string" || !service.trim() ||
      typeof severity !== "string" || !severity.trim()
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
        })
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
        error: "AI service unavailable or response could not be processed."
      });
    }
  }
);

// PROTECTED INCIDENT READ ROUTES

app.get(
  "/api/incidents",
  ...authorizedUsers,
  (req, res) => {
    try {
      const incidents = getAllIncidents();

      res.json({
        total: incidents.length,
        incidents
      });
    } catch (error) {
      res.status(500).json({
        error: "Unable to retrieve incident history."
      });
    }
  }
);

app.get(
  "/api/incidents/stats",
  ...authorizedUsers,
  (req, res) => {
    try {
      res.json(getStatistics());
    } catch (error) {
      res.status(500).json({
        error: "Unable to retrieve statistics."
      });
    }
  }
);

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
        error: "Unable to retrieve incident status history."
      });
    }
  }
);

// INCIDENT STATUS UPDATE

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
        error: "Note must be a non-empty string."
      });
    }

    if (
      status === "Engineer verified" &&
      req.user.role !== "Engineer"
    ) {
      return res.status(403).json({
        error: "Only an authenticated Engineer can verify an incident."
      });
    }

    try {
      const updated = updateIncidentStatus({
        incidentId: req.params.id,
        newStatus: status,
        actor: req.user.name,
        note: typeof note === "string" ? note.trim() : null
      });

      res.json({
        success: true,
        message: "Incident status updated.",
        incident: updated
      });
    } catch (error) {
      if (error.message === "INCIDENT_NOT_FOUND") {
        return res.status(404).json({
          error: "Incident not found."
        });
      }

      if (error.message === "INVALID_STATUS_TRANSITION") {
        return res.status(409).json({
          error: "This status transition is not allowed."
        });
      }

      if (error.message === "ENGINEER_VERIFICATION_REQUIRED") {
        return res.status(400).json({
          error: "Engineer verification note is required."
        });
      }

      console.error("Status update error:", error.message);

      res.status(500).json({
        error: "Unable to update incident status."
      });
    }
  }
);

// INDIVIDUAL INCIDENT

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

// START SERVER

app.listen(PORT, () => {
  console.log(`Gateway running at http://localhost:${PORT}`);
  console.log("SQLite database connected.");
  console.log("Authentication routes enabled.");
  console.log("All incident endpoints are protected.");
});
