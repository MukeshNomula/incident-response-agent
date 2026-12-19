
const express = require("express");
const cors = require("cors");

const {
  createIncident,
  getIncident,
  getAllIncidents,
  getStatistics
} = require("../database/db");

const app = express();
const PORT = 3001;
const AI_SERVICE_URL = "http://127.0.0.1:8001";

app.use(cors());
app.use(express.json({ limit: "1mb" }));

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
      aiService: "unavailable",
      error: error.message
    });
  }
});

app.post("/api/analyze", async (req, res) => {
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
      headers: { "Content-Type": "application/json" },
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
});

app.get("/api/incidents", (req, res) => {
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
});

app.get("/api/incidents/stats", (req, res) => {
  try {
    res.json(getStatistics());
  } catch (error) {
    res.status(500).json({
      error: "Unable to retrieve statistics."
    });
  }
});

app.get("/api/incidents/:id", (req, res) => {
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
});

app.listen(PORT, () => {
  console.log(`Gateway running at http://localhost:${PORT}`);
  console.log("SQLite database connected.");
});
