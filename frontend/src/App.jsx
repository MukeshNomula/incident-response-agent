
import { useState } from "react";
import "./App.css";

function App() {
  const [incident, setIncident] = useState("");
  const [service, setService] = useState("API Gateway");
  const [severity, setSeverity] = useState("High");
  const [result, setResult] = useState("");
  const [loading, setLoading] = useState(false);

  async function analyzeIncident(e) {
    e.preventDefault();

    if (!incident.trim()) {
      setResult("Please enter incident details first.");
      return;
    }

    setLoading(true);
    setResult("");

    try {
      const response = await fetch(
        "http://localhost:3000/api/analyze",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            incident,
            service,
            severity
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || data.error || "Analysis failed");
      }

      setResult(JSON.stringify(data, null, 2));
    } catch (error) {
      setResult(
        "Backend analysis endpoint is not connected yet. " +
        "Your incident form is ready; we'll connect AI next."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <h2>◈ IncidentAI</h2>
        <p className="muted">INCIDENT MANAGEMENT</p>
        <div className="nav active">▦ Overview</div>
        <div className="nav">◉ Analyze Incident</div>
        <div className="nav">◷ Incident History</div>
        <div className="nav">◈ Memory Center</div>
        <div className="sidebar-bottom">
          <span className="status-dot"></span> System online
        </div>
      </aside>

      <main className="main">
        <header>
          <div>
            <p className="muted">OPERATIONS / DASHBOARD</p>
            <h1>Incident Response Center</h1>
            <p className="muted">
              Investigate incidents and learn from previous resolutions.
            </p>
          </div>
          <span className="online">● All systems online</span>
        </header>

        <section className="stats">
          <div className="stat">
            <p className="muted">Total incidents</p>
            <h2>0</h2>
            <small>Awaiting first report</small>
          </div>
          <div className="stat">
            <p className="muted">AI analyses</p>
            <h2>0</h2>
            <small>Ready to analyze</small>
          </div>
          <div className="stat">
            <p className="muted">Memory records</p>
            <h2>0</h2>
            <small>Hindsight connection pending</small>
          </div>
        </section>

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
                onChange={(e) => setService(e.target.value)}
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
                onChange={(e) => setSeverity(e.target.value)}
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
                onChange={(e) => setIncident(e.target.value)}
                placeholder="Example: API requests are returning HTTP 503 errors..."
              />

              <button disabled={loading}>
                {loading ? "Analyzing..." : "Analyze incident →"}
              </button>
            </form>
          </div>

          <div className="panel result-panel">
            <h2>AI investigation</h2>
            <p className="muted">
              Analysis and recommendations will appear here.
            </p>

            <div className="placeholder">
              <div className="brain">◈</div>
              <h3>Ready for investigation</h3>
              <p>
                Submit an incident to begin the analysis workflow.
              </p>
            </div>

            {result && (
              <pre className="result">{result}</pre>
            )}

            <div className="memory">
              <strong>◈ Hindsight Memory</strong>
              <p className="muted">
                Persistent incident learning will be connected next.
              </p>
            </div>
          </div>
        </section>

        <footer>IncidentAI · AI-assisted operations · Human verification required</footer>
      </main>
    </div>
  );
}

export default App;
