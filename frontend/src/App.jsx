
import { useEffect, useState, useCallback } from "react";
import "./App.css";

const API = "http://127.0.0.1:3001";

function App() {
  const [page, setPage] = useState("Overview");
  const [incident, setIncident] = useState("");
  const [service, setService] = useState("API Gateway");
  const [severity, setSeverity] = useState("High");

  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [stats, setStats] = useState({
    totalIncidents: 0,
    successfulAnalyses: 0
  });

  const [loading, setLoading] = useState(false);
  const [systemStatus, setSystemStatus] = useState("Checking...");
  const [memoryStatus, setMemoryStatus] = useState("Not checked");
  const [error, setError] = useState("");

  // Load persistent incident history
  const loadHistory = useCallback(async () => {
    try {
      const response = await fetch(`${API}/api/incidents`);

      if (!response.ok) {
        throw new Error("Could not load incident history");
      }

      const data = await response.json();
      setHistory(Array.isArray(data.incidents) ? data.incidents : []);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  // Load database statistics
  const loadStats = useCallback(async () => {
    try {
      const response = await fetch(`${API}/api/incidents/stats`);

      if (!response.ok) {
        throw new Error("Could not load statistics");
      }

      const data = await response.json();

      setStats({
        totalIncidents: Number(data.totalIncidents) || 0,
        successfulAnalyses: Number(data.successfulAnalyses) || 0
      });
    } catch (err) {
      setError(err.message);
    }
  }, []);

  // Check backend services
  const checkHealth = useCallback(async () => {
    try {
      const response = await fetch(`${API}/api/health`);

      if (!response.ok) {
        throw new Error("Gateway unavailable");
      }

      const data = await response.json();

      const gatewayHealthy = data.gateway === "healthy";
      const databaseHealthy = data.database === "connected";
      const aiHealthy = data.aiService?.status === "healthy";

      if (gatewayHealthy && databaseHealthy && aiHealthy) {
        setSystemStatus("All systems online");
      } else {
        setSystemStatus("Partial service availability");
      }

      setMemoryStatus(
        data.aiService?.hindsight_configured
          ? "Hindsight configured"
          : "Hindsight not confirmed"
      );
    } catch {
      setSystemStatus("Connection unavailable");
      setMemoryStatus("Unable to check");
    }
  }, []);

  // Load backend data when application starts
  useEffect(() => {
    loadHistory();
    loadStats();
    checkHealth();
  }, [loadHistory, loadStats, checkHealth]);

  // Submit incident for AI analysis
  async function analyzeIncident(e) {
    e.preventDefault();

    if (!incident.trim()) {
      setResult({ error: "Please enter incident details first." });
      return;
    }

    setLoading(true);
    setResult(null);
    setError("");

    try {
      const response = await fetch(`${API}/api/analyze`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          incident: incident.trim(),
          service,
          severity
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.detail || data.error || `Request failed (${response.status})`
        );
      }

      setResult(data);

      if (Array.isArray(data.historical_memories)) {
        setMemoryStatus("Historical memory retrieved");
      } else {
        setMemoryStatus("Analysis completed; memory retrieval not confirmed");
      }

      // Reload actual records and statistics from SQLite
      await Promise.all([
        loadHistory(),
        loadStats()
      ]);

    } catch (err) {
      setResult({ error: err.message });
    } finally {
      setLoading(false);
    }
  }

  // Collect memories returned by successful or previous analyses
  const memories = history.flatMap(item => {
    const found = item.analysis?.historical_memories;
    return Array.isArray(found) ? found : [];
  });

  function navigationItem(name, symbol) {
    return (
      <button
        type="button"
        className={`nav ${page === name ? "active" : ""}`}
        onClick={() => setPage(name)}
      >
        {symbol} {name}
      </button>
    );
  }

  function renderOverview() {
    return (
      <>
        <section className="stats">
          <div className="stat">
            <p className="muted">Total incidents</p>
            <h2>{stats.totalIncidents}</h2>
            <small>Stored in SQLite</small>
          </div>

          <div className="stat">
            <p className="muted">AI analyses</p>
            <h2>{stats.successfulAnalyses}</h2>
            <small>Successful analyses</small>
          </div>

          <div className="stat">
            <p className="muted">Memory records retrieved</p>
            <h2>{memories.length}</h2>
            <small>{memoryStatus}</small>
          </div>
        </section>

        <section className="panel">
          <h2>Welcome to IncidentAI</h2>
          <p className="muted">
            Monitor incidents, investigate problems and learn from previous
            engineering resolutions.
          </p>

          <button onClick={() => setPage("Analyze Incident")}>
            Start incident analysis →
          </button>
        </section>

        {error && <p className="result">{error}</p>}
      </>
    );
  }

  function renderAnalyze() {
    return (
      <section className="workspace">
        <div className="panel">
          <h2>Submit an incident</h2>

          <p className="muted">
            Describe the problem your engineering team is experiencing.
          </p>

          <form onSubmit={analyzeIncident}>
            <label>Service affected</label>

            <select
              value={service}
              onChange={e => setService(e.target.value)}
            >
              <option>API Gateway</option>
              <option>Database</option>
              <option>Authentication Service</option>
              <option>Frontend</option>
              <option>Payment Service</option>
            </select>

            <label>Severity</label>

            <select
              value={severity}
              onChange={e => setSeverity(e.target.value)}
            >
              <option>Low</option>
              <option>Medium</option>
              <option>High</option>
              <option>Critical</option>
            </select>

            <label>Incident description / logs</label>

            <textarea
              rows="7"
              value={incident}
              onChange={e => setIncident(e.target.value)}
              placeholder="Example: API requests are returning HTTP 503 errors..."
            />

            <button type="submit" disabled={loading}>
              {loading ? "Analyzing..." : "Analyze incident →"}
            </button>
          </form>
        </div>

        <div className="panel result-panel">
          <h2>AI investigation</h2>

          {!result && (
            <div className="placeholder">
              <div className="brain">◈</div>
              <h3>Ready for investigation</h3>
              <p>Submit an incident to begin the analysis workflow.</p>
            </div>
          )}

          {result?.error && (
            <div className="result">
              <strong>Analysis error</strong>
              <p>{result.error}</p>
            </div>
          )}

          {result && !result.error && (
            <pre className="result">
              {JSON.stringify(result, null, 2)}
            </pre>
          )}

          <div className="memory">
            <strong>◈ Hindsight Memory</strong>
            <p className="muted">{memoryStatus}</p>
          </div>
        </div>
      </section>
    );
  }

  function renderHistory() {
    return (
      <section className="panel">
        <h2>Incident History</h2>

        <p className="muted">
          Persistent incident records retrieved from SQLite.
        </p>

        {history.length === 0 ? (
          <div className="placeholder">
            <h3>No incidents yet</h3>
            <p>Your submitted incidents will appear here.</p>
          </div>
        ) : (
          history.map(item => (
            <div className="memory" key={item.id}>
              <strong>
                {item.service} — {item.severity}
              </strong>

              <p>{item.description}</p>

              <small>
                {new Date(item.created_at).toLocaleString()}
                {" · "}
                {item.status}
              </small>

              <p>
                <small>Incident ID: {item.id}</small>
              </p>
            </div>
          ))
        )}
      </section>
    );
  }

  function renderMemory() {
    return (
      <section className="panel">
        <h2>Hindsight Memory Center</h2>

        <p className="muted">
          Historical memories returned by the AI service.
        </p>

        <div className="memory">
          <strong>Connection status</strong>
          <p>{memoryStatus}</p>
        </div>

        {memories.length === 0 ? (
          <div className="placeholder">
            <h3>No memories retrieved yet</h3>
            <p>
              Run an incident analysis to check historical memory retrieval.
            </p>
          </div>
        ) : (
          memories.map((memory, index) => (
            <div className="memory" key={index}>
              <strong>Historical memory {index + 1}</strong>

              <p>
                {typeof memory === "string"
                  ? memory
                  : JSON.stringify(memory, null, 2)}
              </p>
            </div>
          ))
        )}
      </section>
    );
  }

  function renderPage() {
    switch (page) {
      case "Analyze Incident":
        return renderAnalyze();

      case "Incident History":
        return renderHistory();

      case "Memory Center":
        return renderMemory();

      default:
        return renderOverview();
    }
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <h2>◈ IncidentAI</h2>

        <p className="muted">INCIDENT MANAGEMENT</p>

        {navigationItem("Overview", "▦")}
        {navigationItem("Analyze Incident", "◉")}
        {navigationItem("Incident History", "◷")}
        {navigationItem("Memory Center", "◈")}

        <div className="sidebar-bottom">
          <span className="status-dot" />
          {systemStatus}
        </div>
      </aside>

      <main className="main">
        <header>
          <div>
            <p className="muted">
              OPERATIONS / {page.toUpperCase()}
            </p>

            <h1>
              {page === "Overview"
                ? "Incident Response Center"
                : page}
            </h1>

            <p className="muted">
              Investigate incidents and learn from previous resolutions.
            </p>
          </div>

          <span className="online">● {systemStatus}</span>
        </header>

        {renderPage()}

        <footer>
          IncidentAI · AI-assisted operations · Human verification required
        </footer>
      </main>
    </div>
  );
}

export default App;
