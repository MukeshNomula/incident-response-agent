
const express = require("express");
const cors = require("cors");

const app = express();
const PORT = 3000;

// Python service configuration
const AI_SERVICE_URL = "http://127.0.0.1:8001";

app.use(cors());
app.use(express.json());

// Gateway homepage
app.get("/", (req, res) => {
  res.json({
    message: "Incident Response Gateway is running!"
  });
});

// Check Python AI service
app.get("/api/health", async (req, res) => {
  try {
    const response = await fetch(
      `${AI_SERVICE_URL}/health`
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json(data);
    }

    res.json({
      gateway: "healthy",
      aiService: data
    });

  } catch (error) {
    console.error("Health check error:", error.message);

    res.status(503).json({
      gateway: "healthy",
      aiService: "unavailable",
      error: error.message
    });
  }
});

// Analyze incident
app.post("/api/analyze", async (req, res) => {
  try {
    const response = await fetch(
      `${AI_SERVICE_URL}/analyze`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(req.body)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json(data);
    }

    res.json(data);

  } catch (error) {
    console.error("Analysis error:", error.message);

    res.status(503).json({
      error: "AI service unavailable",
      details: error.message
    });
  }
});

// Start gateway
app.listen(PORT, () => {
  console.log(`Gateway running at http://localhost:${PORT}`);
});
