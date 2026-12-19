
import { useEffect, useState, useCallback } from "react";
import "./App.css";

const API = "http://127.0.0.1:3003";

const TOKEN_KEY = "incidentai_session_token";

// Attach the current login token to every protected API request.
async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const currentToken = sessionStorage.getItem(TOKEN_KEY);

  if (currentToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${currentToken}`);
  }

  return fetch(url, { ...options, headers });
}

const NEXT_STATUS = {
  Analyzed: "Investigating",
  Detected: "Investigating",
  Investigating: "Mitigation in progress",
  "Mitigation in progress": "Resolved"
};

function formatDate(value) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleString();
}

function StatusBadge({ status }) {
  const className = String(status || "Unknown")
    .toLowerCase()
    .replaceAll(" ", "-");

  return (
    <span className={`status-badge status-${className}`}>
      {status || "Unknown"}
    </span>
  );
}

function App() {
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState(() =>
    sessionStorage.getItem(TOKEN_KEY)
  );
  const [user, setUser] = useState(null);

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

  const [selectedIncidentId, setSelectedIncidentId] = useState(null);
  const [statusHistory, setStatusHistory] = useState([]);
  const [statusNote, setStatusNote] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const [loading, setLoading] = useState(false);
  const [systemStatus, setSystemStatus] = useState("Checking...");
  const [memoryStatus, setMemoryStatus] = useState("Not checked");
  const [error, setError] = useState("");
  const [actionMessage, setActionMessage] = useState("");

  const selectedIncident =
    history.find(item => item.id === selectedIncidentId) || null;

  const loadHistory = useCallback(async () => {
    try {
      const response = await apiFetch(`${API}/api/incidents`);
      if (!response.ok) throw new Error("Could not load incident history");

      const data = await response.json();
      const incidents = Array.isArray(data.incidents) ? data.incidents : [];

      setHistory(incidents);
      setSelectedIncidentId(current => {
        if (current && incidents.some(item => item.id === current)) {
          return current;
        }
        return incidents[0]?.id || null;
      });
    } catch (err) {
      setError(err.message);
    }
  }, [token]);

  const loadStats = useCallback(async () => {
    try {
      const response = await apiFetch(`${API}/api/incidents/stats`);
      if (!response.ok) throw new Error("Could not load statistics");

      const data = await response.json();
      setStats({
        totalIncidents: Number(data.totalIncidents) || 0,
        successfulAnalyses: Number(data.successfulAnalyses) || 0
      });
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const checkHealth = useCallback(async () => {
    try {
      const response = await fetch(`${API}/api/health`);
      if (!response.ok) throw new Error("Gateway unavailable");

      const data = await response.json();
      const healthy =
        data.gateway === "healthy" &&
        data.database === "connected" &&
        data.aiService?.status === "healthy";

      setSystemStatus(
        healthy ? "All systems online" : "Partial service availability"
      );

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

  const loadIncidentTimeline = useCallback(async id => {
    if (!id) {
      setStatusHistory([]);
      return;
    }

    try {
      const response = await apiFetch(`${API}/api/incidents/${id}/history`);
      if (!response.ok) throw new Error("Could not load incident timeline");

      const data = await response.json();
      setStatusHistory(Array.isArray(data.history) ? data.history : []);
    } catch (err) {
      setError(err.message);
      setStatusHistory([]);
    }
  }, []);

  // Restore the previous login session when the app opens.
  useEffect(() => {
    let active = true;

    async function restoreSession() {
      if (!token) {
        if (active) setAuthReady(true);
        return;
      }

      try {
        const response = await fetch(`${API}/api/auth/me`, {
          headers: {
            Authorization: `Bearer ${token}`
          }
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error("Session expired. Please sign in again.");
        }

        if (active) {
          setUser(data.user || data);
        }
      } catch {
        sessionStorage.removeItem(TOKEN_KEY);
        if (active) {
          setToken(null);
          setUser(null);
        }
      } finally {
        if (active) setAuthReady(true);
      }
    }

    restoreSession();

    return () => {
      active = false;
    };
  }, []);

  // Load dashboard information only after authentication succeeds.
  useEffect(() => {
    if (!user) return;

    loadHistory();
    loadStats();
    checkHealth();
  }, [user, loadHistory, loadStats, checkHealth]);

  useEffect(() => {
    if (user) loadIncidentTimeline(selectedIncidentId);
  }, [user, selectedIncidentId, loadIncidentTimeline]);

  async function handleLogin(e) {
    e.preventDefault();
    setAuthError("");

    if (!email.trim() || !password) {
      setAuthError("Enter your email and password.");
      return;
    }

    setAuthLoading(true);

    try {
      const response = await fetch(`${API}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: email.trim(),
          password
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message || data.error || "Login failed. Check your credentials."
        );
      }

      if (!data.token) {
        throw new Error("The server did not return an authentication token.");
      }

      sessionStorage.setItem(TOKEN_KEY, data.token);
      setToken(data.token);
      setUser(data.user || null);
      setPassword("");
      setPage("Overview");
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
      setAuthReady(true);
    }
  }

  function handleLogout() {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setPassword("");
    setEmail("");
    setHistory([]);
    setStats({ totalIncidents: 0, successfulAnalyses: 0 });
    setSelectedIncidentId(null);
    setStatusHistory([]);
    setResult(null);
    setActionMessage("");
    setError("");
    setAuthError("");
    setPage("Overview");
  }

  async function analyzeIncident(e) {
    e.preventDefault();

    if (!incident.trim()) {
      setResult({ error: "Please enter incident details first." });
      return;
    }

    setLoading(true);
    setResult(null);
    setError("");
    setActionMessage("");

    try {
      const response = await apiFetch(`${API}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
      setMemoryStatus(
        Array.isArray(data.historical_memories)
          ? "Historical memory retrieved"
          : "Analysis completed; memory retrieval not confirmed"
      );

      await Promise.all([loadHistory(), loadStats()]);
      setPage("Analyze Incident");
    } catch (err) {
      setResult({ error: err.message });
    } finally {
      setLoading(false);
    }
  }

  async function updateIncidentStatus() {
    if (!selectedIncident || !token) return;

    const nextStatus =
      selectedIncident.status === "Resolved" && user?.role === "Engineer"
        ? "Engineer verified"
        : NEXT_STATUS[selectedIncident.status];

    if (!nextStatus) return;

    if (!statusNote.trim()) {
      setActionMessage("Please enter a note before updating the status.");
      return;
    }

    setUpdatingStatus(true);
    setActionMessage("");

    try {
      const response = await apiFetch(
        `${API}/api/incidents/${selectedIncident.id}/status`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            status: nextStatus,
            note: statusNote.trim()
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message || data.error || "Status update failed"
        );
      }

      setStatusNote("");
      setActionMessage(`Incident moved to ${nextStatus}.`);

      await Promise.all([
        loadHistory(),
        loadStats(),
        loadIncidentTimeline(selectedIncident.id)
      ]);
    } catch (err) {
      setActionMessage(err.message);
    } finally {
      setUpdatingStatus(false);
    }
  }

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
        <span>{symbol}</span> {name}
      </button>
    );
  }

  function renderLogin() {
    if (!authReady) {
      return (
        <div className="auth-screen">
          <div className="auth-card">
            <h1>IncidentAI</h1>
            <p className="muted">Checking your session...</p>
          </div>
        </div>
      );
    }

    return (
      <div className="auth-screen">
        <form className="auth-card" onSubmit={handleLogin}>
          <div className="auth-logo">◈</div>
          <h1>IncidentAI</h1>
          <p className="muted">
            Secure engineering incident response workspace
          </p>

          <div className="auth-divider" />

          <label htmlFor="login-email">Email address</label>
          <input
            id="login-email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="Enter your registered email"
            required
          />

          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            placeholder="Enter your password"
            required
          />

          {authError && (
            <p className="message error-message">{authError}</p>
          )}

          <button type="submit" disabled={authLoading}>
            {authLoading ? "Signing in..." : "Sign in to dashboard"}
          </button>

          <p className="auth-footnote">
            Authorized Admin and Engineer accounts only.
          </p>
        </form>
      </div>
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
            <small>Reported by database statistics</small>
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

        <section className="panel overview-incidents">
          <div className="section-heading">
            <div>
              <h2>Recent incidents</h2>
              <p className="muted">Latest records from the database.</p>
            </div>
            <button
              className="secondary-button"
              onClick={() => setPage("Incident History")}
            >
              View all
            </button>
          </div>

          {history.slice(0, 4).map(item => (
            <button
              className="incident-row"
              key={item.id}
              onClick={() => {
                setSelectedIncidentId(item.id);
                setPage("Incident History");
              }}
            >
              <span>
                <strong>{item.service}</strong>
                <small>{item.severity} severity</small>
              </span>
              <StatusBadge status={item.status} />
            </button>
          ))}
        </section>

        {error && <p className="message error-message">{error}</p>}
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
            <select value={service} onChange={e => setService(e.target.value)}>
              <option>API Gateway</option>
              <option>Database</option>
              <option>Authentication Service</option>
              <option>Frontend</option>
              <option>Payment Service</option>
            </select>

            <label>Severity</label>
            <select value={severity} onChange={e => setSeverity(e.target.value)}>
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
            <div className="message error-message">
              <strong>Analysis error</strong>
              <p>{result.error}</p>
            </div>
          )}

          {result && !result.error && (
            <pre className="result">{JSON.stringify(result, null, 2)}</pre>
          )}

          <div className="memory">
            <strong>◈ Hindsight Memory</strong>
            <p className="muted">{memoryStatus}</p>
          </div>
        </div>
      </section>
    );
  }

  function renderTimeline() {
    if (!selectedIncident) {
      return <p className="muted">Select an incident to view its timeline.</p>;
    }

    const initialStatus =
      statusHistory.length > 0
        ? statusHistory[0].from_status
        : selectedIncident.status;

    return (
      <div className="timeline">
        <div className="timeline-item">
          <span className="timeline-dot" />
          <div>
            <strong>Incident recorded</strong>
            <p className="muted">{initialStatus}</p>
            <small>{formatDate(selectedIncident.created_at)}</small>
          </div>
        </div>

        {statusHistory.map(entry => (
          <div className="timeline-item" key={entry.id}>
            <span className="timeline-dot" />
            <div>
              <strong>{entry.to_status}</strong>
              <p className="muted">
                {entry.from_status} → {entry.to_status}
              </p>
              <p>{entry.note || "No note provided."}</p>
              <small>
                {entry.actor} · {formatDate(entry.created_at)}
              </small>
            </div>
          </div>
        ))}
      </div>
    );
  }

  function renderHistory() {
    const nextStatus = selectedIncident
      ? selectedIncident.status === "Resolved" && user?.role === "Engineer"
        ? "Engineer verified"
        : NEXT_STATUS[selectedIncident.status]
      : null;

    return (
      <section className="history-layout">
        <div className="panel incident-list">
          <div className="section-heading">
            <div>
              <h2>Incident History</h2>
              <p className="muted">Persistent SQLite records.</p>
            </div>
            <button
              className="secondary-button"
              onClick={() => {
                loadHistory();
                loadStats();
              }}
            >
              Refresh
            </button>
          </div>

          {history.length === 0 ? (
            <div className="placeholder">
              <h3>No incidents yet</h3>
              <p>Your submitted incidents will appear here.</p>
            </div>
          ) : (
            history.map(item => (
              <button
                type="button"
                className={`incident-row ${
                  selectedIncidentId === item.id ? "selected" : ""
                }`}
                key={item.id}
                onClick={() => setSelectedIncidentId(item.id)}
              >
                <span>
                  <strong>{item.service} — {item.severity}</strong>
                  <small>{formatDate(item.created_at)}</small>
                </span>
                <StatusBadge status={item.status} />
              </button>
            ))
          )}
        </div>

        <div className="panel incident-detail">
          {selectedIncident ? (
            <>
              <div className="section-heading">
                <div>
                  <p className="muted">INCIDENT DETAILS</p>
                  <h2>{selectedIncident.service}</h2>
                </div>
                <StatusBadge status={selectedIncident.status} />
              </div>

              <p>{selectedIncident.description}</p>
              <p className="muted">
                Severity: {selectedIncident.severity}
              </p>
              <p className="muted incident-id">
                ID: {selectedIncident.id}
              </p>

              <div className="detail-divider" />
              <h3>Lifecycle timeline</h3>
              {renderTimeline()}

              {nextStatus && (
                <div className="status-editor">
                  <h3>
                    {nextStatus === "Engineer verified"
                      ? "Engineer verification"
                      : "Advance incident status"}
                  </h3>
                  <p className="muted">
                    Next stage: <strong>{nextStatus}</strong>
                  </p>

                  <label htmlFor="status-note">Update note</label>
                  <textarea
                    id="status-note"
                    rows="3"
                    value={statusNote}
                    onChange={e => setStatusNote(e.target.value)}
                    placeholder="Describe the work completed or investigation progress..."
                  />

                  <button
                    onClick={updateIncidentStatus}
                    disabled={updatingStatus}
                  >
                    {updatingStatus ? "Updating..." : `Move to ${nextStatus}`}
                  </button>

                  {actionMessage && (
                    <p className="message">{actionMessage}</p>
                  )}
                </div>
              )}

              {!nextStatus && (
                <p className="muted">
                  {selectedIncident.status === "Resolved" &&
                  user?.role !== "Engineer"
                    ? "Waiting for an authenticated Engineer to verify this resolution."
                    : "No further standard lifecycle transition is available."}
                </p>
              )}
            </>
          ) : (
            <div className="placeholder">
              <h3>Select an incident</h3>
              <p>Choose an incident from the list to inspect its details.</p>
            </div>
          )}
        </div>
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
            <p>Run an incident analysis to check historical memory retrieval.</p>
          </div>
        ) : (
          memories.map((memory, index) => (
            <div className="memory" key={index}>
              <strong>Historical memory {index + 1}</strong>
              <pre className="result">
                {typeof memory === "string"
                  ? memory
                  : JSON.stringify(memory, null, 2)}
              </pre>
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

  if (!user) {
    return renderLogin();
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <h2>◈ IncidentAI</h2>
        <p className="muted">INCIDENT MANAGEMENT</p>

        {navigationItem("Overview", "▦")}
        {navigationItem("Analyze Incident", "◎")}
        {navigationItem("Incident History", "◷")}
        {navigationItem("Memory Center", "◈")}

        <div className="sidebar-bottom">
          <span className="status-dot" /> {systemStatus}
        </div>
      </aside>

      <main className="main">
        <header>
          <div>
            <p className="muted">OPERATIONS / {page.toUpperCase()}</p>
            <h1>
              {page === "Overview" ? "Incident Response Center" : page}
            </h1>
            <p className="muted">
              Investigate incidents and learn from previous resolutions.
            </p>
          </div>

          <div className="user-controls">
            <div className="user-info">
              <strong>{user.name || "Signed-in user"}</strong>
              <span>{user.role || "Account"}</span>
            </div>
            <button
              type="button"
              className="secondary-button logout-button"
              onClick={handleLogout}
            >
              Log out
            </button>
          </div>
        </header>

        <div className="system-banner">
          <span className="online">{systemStatus}</span>
          <span className="role-label">
            Signed in as {user.role || "User"}
          </span>
        </div>

        {renderPage()}

        <footer>
          IncidentAI · AI-assisted operations · Human verification required
        </footer>
      </main>
    </div>
  );
}

export default App;
