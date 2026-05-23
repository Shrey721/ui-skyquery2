"use client"

import { useState, useCallback, useEffect } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { PanelLeft, LogOut } from "lucide-react"
import { AnimatedWave } from "@/components/animated-wave"
import { LandingHero } from "@/components/landing-hero"
import { ChatSidebar } from "@/components/chat-sidebar"
import { ChatWorkspace } from "@/components/chat-workspace"
import { ChatInputBar } from "@/components/chat-input-bar"
import { ThinkingTransition } from "@/components/thinking-transition"
import { executeQuery, getCurrentUser, getGithubLoginUrl, logoutUser, getActiveConnection, getMetadataSchema, testConnection, fullConnect, discoverMetadata, disconnectConnection, discoverSources, saveSelectedSources, refreshSelectedContext } from "@/lib/api"
import { SkyQueryLogo } from "@/components/skyquery-logo"
import { ThemeToggle } from "@/components/theme-toggle"
import { AuthGate } from "@/components/auth-gate"
import { ConnectionSetup } from "@/components/connection-setup"
import type { MockResponse } from "@/lib/mock-data"

type QueryContext = {
  action_type?: string
  action_label?: string
  previous_question?: string
  previous_result_intent?: any
  previous_sql?: string
  previous_columns?: string[]
  previous_rows?: any[]
  metadata_context?: any
}


export interface ChatMessage {
  id: string
  query: string
  response: MockResponse | null
  timestamp: string
  isLoading: boolean
  attachedCSV?: { name: string; headers: string[]; rows: any[] } | null
  queryContext?: QueryContext | null
}

export interface ChatSession {
  id: string
  title: string
  messages: ChatMessage[]
  createdAt: string
}

type AppPhase = "loading" | "auth" | "connection" | "landing" | "thinking" | "workspace"

function isMetadataContext(context?: QueryContext | null): boolean {
  const intent = context?.previous_result_intent
  const category = typeof intent === "string" ? intent : intent?.category
  return category === "metadata"
}

function validateQuery(query: string, schemaMetadata: any, queryContext?: QueryContext | null): boolean {
  const trimmed = query.trim();
  if (trimmed.length < 3) return false;
  if (isMetadataContext(queryContext)) return true;

  const words = trimmed.toLowerCase()
    .replace(/[^a-z0-9\s]/g, "") // remove punctuation
    .split(/\s+/)
    .filter(w => w.length > 0);

  if (words.length === 0) return false;

  // Comprehensive aviation-domain and standard query term dictionary
  const validDomainTerms = new Set([
    // Aviation terms
    "flight", "flights", "airport", "airports", "weather", "radar", "track", "tracks", 
    "plane", "planes", "airplane", "airplanes", "airline", "airlines", "route", "routes", 
    "altitude", "altitudes", "speed", "speeds", "delay", "delays", "status", "coordinate", 
    "coordinates", "pilot", "pilots", "carrier", "carriers", "icao", "iata", "observation", 
    "observations", "elevation", "elevations", "wind", "temp", "temperature", "cloud", "rain",
    "aircraft", "aircrafts", "aviation", "skyquery", "sky", "query",

    // SQL / Query keywords
    "show", "list", "get", "find", "select", "what", "where", "how", "who", "when", 
    "average", "avg", "max", "min", "sum", "total", "group", "sort", "order", "filter", 
    "limit", "count", "by", "top", "latest", "highest", "lowest", "many", "much", "all",
    "chart", "graph", "table", "visualize", "view",

    // CSV / Attachments
    "csv", "file", "attachment", "uploaded", "upload", "dataset", "data"
  ]);

  // Extract table and column names from schemaMetadata
  if (schemaMetadata && schemaMetadata.tables) {
    schemaMetadata.tables.forEach((t: any) => {
      if (t.name) {
        validDomainTerms.add(t.name.toLowerCase());
        // Also split table names by underscore/hyphen
        t.name.toLowerCase().split(/[-_]/).forEach((sub: string) => {
          if (sub.length > 2) validDomainTerms.add(sub);
        });
      }
      if (t.columns) {
        t.columns.forEach((c: any) => {
          if (c.name) {
            validDomainTerms.add(c.name.toLowerCase());
            c.name.toLowerCase().split(/[-_]/).forEach((sub: string) => {
              if (sub.length > 2) validDomainTerms.add(sub);
            });
          }
        });
      }
    });
  }

  // Check if at least one word is in our validDomainTerms list
  const hasValidWord = words.some(w => validDomainTerms.has(w));
  return hasValidWord;
}

function generateSessionTitle(query: string): string {
  if (!query) return "New Analysis";
  let clean = query.toLowerCase().trim();

  // Strip common conversational/command prefixes
  const prefixes = [
    "show me the", "show me", "query the", "query for", "query",
    "list all", "list the", "list", "get all", "get", "find all",
    "find", "display the", "display", "please show", "please"
  ];

  for (const prefix of prefixes) {
    if (clean.startsWith(prefix + " ")) {
      clean = clean.substring(prefix.length).trim();
      break;
    }
  }

  // Strip question marks or punctuation at the end
  clean = clean.replace(/[?.,!;:]+$/, "").trim();

  if (!clean) return "New Analysis";

  // Convert to Title Case
  const words = clean.split(/\s+/);
  const titleCaseWords = words.map(word => {
    if (!word) return "";
    return word.charAt(0).toUpperCase() + word.slice(1);
  });

  // Limit to 4 to 6 words
  const resultWords = titleCaseWords.slice(0, 6);

  let title = resultWords.join(" ");
  if (words.length > 6) {
    title += "...";
  }

  return title;
}

function buildPreviousQueryContext(session?: ChatSession | null, actionContext?: QueryContext | null): QueryContext | null {
  const previous = session?.messages?.slice().reverse().find((message) => message.response)
  if (!previous?.response && !actionContext) return null

  const response: any = previous?.response || {}
  return {
    ...(actionContext || {}),
    previous_question: actionContext?.previous_question || previous?.query,
    previous_result_intent: actionContext?.previous_result_intent || response.result_intent || response.rendering?.mode,
    previous_sql: actionContext?.previous_sql || response.sql,
    previous_columns: actionContext?.previous_columns || response.tableHeaders || [],
    previous_rows: actionContext?.previous_rows || (response.rows || []).slice(0, 25),
    metadata_context: actionContext?.metadata_context || response.rendering?.metadata_context,
  }
}

function buildBackendErrorResponse(errorMsg: string, error?: any): MockResponse {
  if (error?.error_type === "connector_connection_failed") {
    const generatedSql = error.generated_sql || error.sql || "";
    return {
      summary: error.user_message || "The SQL was generated correctly, but SkyQuery could not reach the connected data source.",
      kpis: [],
      chartTitle: "Connector unavailable",
      chartBars: [],
      tableHeaders: [],
      tableRows: [],
      sql: generatedSql,
      generatedSql,
      followUps: [],
      rowCount: 0,
      resultType: "invalid",
      isMockFallback: false,
      executionError: error.user_message || errorMsg,
      errorType: error.error_type,
      source: error.source || error.catalog,
      suggestedFixes: [
        "Check Trino container",
        "Check Postgres container",
        "Verify connector credentials",
        "Retry query",
      ],
    }
  }

  return {
    summary: "The backend could not complete this query. Review the diagnostics below and adjust the request.",
    kpis: [],
    chartTitle: "Query Error",
    chartBars: [],
    tableHeaders: [],
    tableRows: [],
    sql: "",
    followUps: [],
    rowCount: 0,
    resultType: "invalid",
    isMockFallback: false,
    executionError: errorMsg,
  }
}

export default function SkyQueryApp() {
  const [phase, setPhase] = useState<AppPhase>("loading")
  const [user, setUser] = useState<any>(null)
  const [connection, setConnection] = useState<any>(null)
  const [schemaMetadata, setSchemaMetadata] = useState<any>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [isTyping, setIsTyping] = useState(false)
  const [pendingQuery, setPendingQuery] = useState<string | null>(null)
  const [pendingCSV, setPendingCSV] = useState<{ name: string; headers: string[]; rows: any[] } | null>(null)
  const [isRefreshingMetadata, setIsRefreshingMetadata] = useState(false)
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false)
  const [isOnboardingCompleting, setIsOnboardingCompleting] = useState(false)

  const currentSession = sessions.find((s) => s.id === currentSessionId) || null

  // LocalStorage persistence helpers per user
  const saveSessions = (username: string, sessionsList: ChatSession[], activeSessionId: string | null) => {
    try {
      const data = {
        sessions: sessionsList,
        currentSessionId: activeSessionId
      };
      localStorage.setItem(`skyquery_sessions_${username}`, JSON.stringify(data));
    } catch (e) {
      console.error("Failed to save sessions to localStorage", e);
    }
  };

  const loadSessions = (username: string) => {
    try {
      const stored = localStorage.getItem(`skyquery_sessions_${username}`);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (e) {
      console.error("Failed to load sessions from localStorage", e);
    }
    return { sessions: [], currentSessionId: null };
  };

  const clearSessions = (username: string) => {
    try {
      localStorage.removeItem(`skyquery_sessions_${username}`);
    } catch (e) {
      console.error("Failed to clear sessions in localStorage", e);
    }
  };

  // Auto-save sessions whenever sessions, currentSessionId, or user changes
  useEffect(() => {
    if (user && user.username) {
      saveSessions(user.username, sessions, currentSessionId);
    }
  }, [sessions, currentSessionId, user]);

  // Fetch initial state
  useEffect(() => {
    // 1. Capture and process URL parameters at startup
    const urlParams = new URLSearchParams(window.location.search);
    const sharedQuery = urlParams.get("q");
    if (sharedQuery) {
      sessionStorage.setItem("pending_share_query", sharedQuery);
    }
    
    const urlSessionId = urlParams.get("session_id");
    if (urlSessionId) {
      console.log("[Auth Bootstrap] Captured session_id redirect:", urlSessionId);
      localStorage.setItem("skyquery_session_id", urlSessionId);
    }

    if (sharedQuery || urlSessionId) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    async function loadInitialState() {
      console.log("[Auth Bootstrap] Current Frontend URL:", window.location.href);
      console.log("[Auth Bootstrap] Backend API URL Base:", process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000");
      console.log("[Auth Bootstrap] Active localStorage session_id:", localStorage.getItem("skyquery_session_id"));
      
      try {
        const u = await getCurrentUser();
        console.log("[Auth Bootstrap] auth/me response:", u);
        
        if (!u) {
          console.log("[Auth Bootstrap] Unauthenticated session. Transitioning to AuthGate.");
          setPhase("auth");
          return;
        }
        
        console.log("[Auth Bootstrap] Session restored successfully for:", u.username);
        setUser(u);

        // Restore user sessions from localStorage
        const restored = loadSessions(u.username);
        setSessions(restored.sessions);
        setCurrentSessionId(restored.currentSessionId);

        // Check if user just completed a fresh GitHub authorization
        const justAuthorized = sessionStorage.getItem("just_authorized_github") === "true";

        const conn = await getActiveConnection();
        if (conn && conn.is_active) {
          setConnection(conn);
        }

        const meta = await getMetadataSchema();
        if (meta && meta.tables && meta.tables.length > 0) {
          setSchemaMetadata(meta);
        }

        // Force connection setup if no active connection exists, schema is missing, OR they just logged in/authorized fresh!
        if (!conn || !conn.is_active || !meta || !meta.tables || meta.tables.length === 0 || justAuthorized) {
          setPhase("connection");
          return;
        }

        // Check for pending share query!
        const pendingShare = sessionStorage.getItem("pending_share_query");
        if (pendingShare) {
          sessionStorage.removeItem("pending_share_query");
          const sessionId = `session-${Date.now()}`
          const newSession: ChatSession = {
            id: sessionId,
            title: generateSessionTitle(pendingShare),
            messages: [],
            createdAt: new Date().toISOString(),
          }
          setSessions((prev) => [newSession, ...prev])
          setCurrentSessionId(sessionId)
          setPendingQuery(pendingShare)
          setPhase("thinking")
          return;
        }

        // Determine if we should restore to workspace or landing
        let restoredPhase: AppPhase = "landing";
        if (restored.currentSessionId) {
          const activeSess = restored.sessions.find((s: any) => s.id === restored.currentSessionId);
          if (activeSess && activeSess.messages && activeSess.messages.length > 0) {
            restoredPhase = "workspace";
            setSidebarOpen(true);
          }
        }

        setPhase(restoredPhase);
      } catch (e) {
        console.error("Error during initial state load:", e);
        setPhase("auth");
      }
    }
    loadInitialState();
  }, []);

  const handleLogout = async () => {
    await logoutUser();
    localStorage.removeItem("skyquery_session_id");
    setUser(null);
    setConnection(null);
    setSchemaMetadata(null);
    setSessions([]);
    setCurrentSessionId(null);
    setPhase("auth");
  };

  const handleRefreshMetadata = async () => {
    setIsRefreshingMetadata(true)
    try {
      const meta = await discoverMetadata();
      setSchemaMetadata(meta);
    } catch (e) {
      console.error("Failed to refresh metadata", e);
    } finally {
      setIsRefreshingMetadata(false)
    }
  };

  const handleDisconnectDB = async () => {
    try {
      await disconnectConnection();
    } catch (e) {
      console.error("Failed to disconnect DB", e);
    }
    setConnection(null);
    setSchemaMetadata(null);
    setPhase("connection");
  };

  const addMessageToSession = useCallback(
    (
      sessionId: string,
      query: string,
      attachedCSV?: { name: string; headers: string[]; rows: any[] } | null,
      actionContext?: QueryContext | null
    ) => {
      const messageId = `msg-${Date.now()}`
      const currentSess = sessions.find((s) => s.id === sessionId)
      const queryContext = buildPreviousQueryContext(currentSess, actionContext)
      const newMessage: ChatMessage = {
        id: messageId,
        query,
        response: null,
        timestamp: new Date().toISOString(),
        isLoading: true,
        attachedCSV,
        queryContext,
      }

      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, messages: [...s.messages, newMessage] }
            : s
        )
      )

      // Start API call, fallback to mock data
      const runQuery = async () => {
        // Validation check
        const isValid = validateQuery(query, schemaMetadata, queryContext);
        if (!isValid) {
          const invalidResponse: MockResponse = {
            summary: "I couldnâ€™t understand this query. Try asking about flights, airports, weather, or radar tracks.",
            kpis: [],
            chartTitle: "Invalid Query",
            chartBars: [],
            tableHeaders: [],
            tableRows: [],
            sql: "",
            followUps: [
              "Show flights grouped by status",
              "Show airports sorted by elevation",
              "Show weather observations over time"
            ],
            rowCount: 0,
            resultType: "invalid",
            isMockFallback: false
          };

          setTimeout(() => {
            setSessions((prev) =>
              prev.map((s) =>
                s.id === sessionId
                  ? {
                      ...s,
                      messages: s.messages.map((m) =>
                        m.id === messageId
                          ? { ...m, response: invalidResponse, isLoading: false }
                          : m
                      ),
                    }
                  : s
              )
            );
          }, 400);
          return;
        }

        let csvFile = attachedCSV;
        if (!csvFile && sessionId) {
          const sess = sessions.find((s) => s.id === sessionId);
          if (sess && sess.messages) {
            // Find the most recent message that had an attachedCSV
            for (let i = sess.messages.length - 1; i >= 0; i--) {
              const msg = sess.messages[i];
              if (msg.attachedCSV) {
                csvFile = msg.attachedCSV;
                break;
              }
            }
          }
        }

        const queryLower = query.toLowerCase();
        const hasCsvWord = queryLower.includes("csv") || queryLower.includes("attachment") || queryLower.includes("uploaded") || (csvFile && queryLower.includes(csvFile.name.toLowerCase().split(".")[0]));
        
        if (csvFile && hasCsvWord) {
          const headers = csvFile.headers;
          const rows = csvFile.rows;
          
          const numericCols = headers.filter(h => {
            return rows.some(r => {
              const val = Number(r[h]);
              return !isNaN(val) && String(r[h]).trim() !== "";
            });
          });
          const categoricalCols = headers.filter(h => !numericCols.includes(h));

          const mockResponse: MockResponse = {
            summary: `Successfully parsed and visualized attached dataset: ${csvFile.name}. Identified ${categoricalCols.length} categorical columns and ${numericCols.length} numeric metrics.`,
            kpis: [
              { label: "Total Rows", value: String(rows.length), sub: "Uploaded CSV rows" },
              { label: "Attributes", value: String(headers.length), sub: "Data columns" },
              { label: "Numeric Columns", value: String(numericCols.length), sub: numericCols.join(", ") || "None" },
              { label: "Categorical Columns", value: String(categoricalCols.length), sub: categoricalCols.slice(0, 2).join(", ") || "None" }
            ],
            chartTitle: `Visualizing attachment: ${csvFile.name}`,
            chartBars: rows.slice(0, 10).map((r, idx) => ({
              label: String(r[categoricalCols[0] || headers[0]] || `Row ${idx + 1}`),
              value: Number(r[numericCols[0] || headers[0]]) || 0,
              color: "primary"
            })),
            tableHeaders: headers,
            tableRows: rows.map(r => ({
              cells: headers.map(h => String(r[h] || ""))
            })),
            sql: `-- Custom query executed on client-side uploaded CSV:\nSELECT * FROM read_csv('${csvFile.name}')`,
            followUps: [`Summarize ${csvFile.name}`, `Analyze data in ${csvFile.name}`],
            rowCount: rows.length,
            resultType: "chart",
            rows: rows,
            isMockFallback: true
          };

          setTimeout(() => {
            setSessions((prev) =>
              prev.map((s) =>
                s.id === sessionId
                  ? {
                      ...s,
                      messages: s.messages.map((m) =>
                        m.id === messageId
                          ? { ...m, response: mockResponse, isLoading: false }
                          : m
                      ),
                    }
                  : s
              )
            );
          }, 600);
          return;
        }

        try {
          const apiResponse = await executeQuery(query, sessionId, csvFile, queryContext);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionId
                ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === messageId
                      ? { ...m, response: apiResponse, isLoading: false }
                      : m
                  ),
                }
                : s
            )
          );
        } catch (error: any) {
          console.error("Backend failed:", error);
          const errorMsg = error?.message || String(error);
          
          let responseObj: any;
          if (errorMsg.includes("401") || errorMsg.toLowerCase().includes("unauthorized") || errorMsg.toLowerCase().includes("expired") || errorMsg.toLowerCase().includes("reconnect") || errorMsg.toLowerCase().includes("auth")) {
            responseObj = {
              summary: "Live Copilot session expired or unavailable. Please reconnect authentication.",
              kpis: [],
              chartTitle: "Authentication Required",
              chartBars: [],
              tableHeaders: [],
              tableRows: [],
              sql: "",
              followUps: [],
              rowCount: 0,
              resultType: "invalid",
              isMockFallback: false,
              executionError: "Live Copilot session expired or unavailable. Please reconnect authentication."
            };
          } else {
            responseObj = buildBackendErrorResponse(errorMsg, error);
          }

          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionId
                ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === messageId
                      ? { ...m, response: responseObj, isLoading: false }
                      : m
                  ),
                }
                : s
            )
          );
        }
      };

      runQuery();
    },
    [sessions]
  )

  const handleRefreshQuery = useCallback(
    async (sessionId: string, messageId: string, query: string) => {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === messageId ? { ...m, isLoading: true, response: null } : m
                ),
              }
            : s
        )
      );

      try {
        const currentSess = sessions.find((s) => s.id === sessionId);
        const msgObj = currentSess?.messages.find((m) => m.id === messageId);
        const attachedCSV = msgObj?.attachedCSV || null;
        const queryContext = msgObj?.queryContext || buildPreviousQueryContext(currentSess);

        const queryLower = query.toLowerCase();
        const hasCsvWord = queryLower.includes("csv") || queryLower.includes("attachment") || queryLower.includes("uploaded") || (attachedCSV && queryLower.includes(attachedCSV.name.toLowerCase().split(".")[0]));

        if (attachedCSV && hasCsvWord) {
          const headers = attachedCSV.headers;
          const rows = attachedCSV.rows;
          
          const numericCols = headers.filter(h => {
            return rows.some(r => {
              const val = Number(r[h]);
              return !isNaN(val) && String(r[h]).trim() !== "";
            });
          });
          const categoricalCols = headers.filter(h => !numericCols.includes(h));

          const mockResponse: MockResponse = {
            summary: `Successfully parsed and visualized attached dataset: ${attachedCSV.name}. Identified ${categoricalCols.length} categorical columns and ${numericCols.length} numeric metrics.`,
            kpis: [
              { label: "Total Rows", value: String(rows.length), sub: "Uploaded CSV rows" },
              { label: "Attributes", value: String(headers.length), sub: "Data columns" },
              { label: "Numeric Columns", value: String(numericCols.length), sub: numericCols.join(", ") || "None" },
              { label: "Categorical Columns", value: String(categoricalCols.length), sub: categoricalCols.slice(0, 2).join(", ") || "None" }
            ],
            chartTitle: `Visualizing attachment: ${attachedCSV.name}`,
            chartBars: rows.slice(0, 10).map((r, idx) => ({
              label: String(r[categoricalCols[0] || headers[0]] || `Row ${idx + 1}`),
              value: Number(r[numericCols[0] || headers[0]]) || 0,
              color: "primary"
            })),
            tableHeaders: headers,
            tableRows: rows.map(r => ({
              cells: headers.map(h => String(r[h] || ""))
            })),
            sql: `-- Custom query executed on client-side uploaded CSV:\nSELECT * FROM read_csv('${attachedCSV.name}')`,
            followUps: [`Summarize ${attachedCSV.name}`, `Analyze data in ${attachedCSV.name}`],
            rowCount: rows.length,
            resultType: "chart",
            rows: rows,
            isMockFallback: true
          };

          setTimeout(() => {
            setSessions((prev) =>
              prev.map((s) =>
                s.id === sessionId
                  ? {
                      ...s,
                      messages: s.messages.map((m) =>
                        m.id === messageId
                          ? { ...m, response: mockResponse, isLoading: false }
                          : m
                      ),
                    }
                  : s
              )
            );
          }, 600);
          return;
        }

        const apiResponse = await executeQuery(query, sessionId, attachedCSV, queryContext);
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === messageId ? { ...m, response: apiResponse, isLoading: false } : m
                  ),
                }
              : s
          )
        );
      } catch (error: any) {
        console.error("Backend failed:", error);
        const errorMsg = error?.message || String(error);
        
        let responseObj: any;
        if (errorMsg.includes("401") || errorMsg.toLowerCase().includes("unauthorized") || errorMsg.toLowerCase().includes("expired") || errorMsg.toLowerCase().includes("reconnect") || errorMsg.toLowerCase().includes("auth")) {
          responseObj = {
            summary: "Live Copilot session expired or unavailable. Please reconnect authentication.",
            kpis: [],
            chartTitle: "Authentication Required",
            chartBars: [],
            tableHeaders: [],
            tableRows: [],
            sql: "",
            followUps: [],
            rowCount: 0,
            resultType: "invalid",
            isMockFallback: false,
            executionError: "Live Copilot session expired or unavailable. Please reconnect authentication."
          };
        } else {
          responseObj = buildBackendErrorResponse(errorMsg, error);
        }

        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === messageId ? { ...m, response: responseObj, isLoading: false } : m
                  ),
                }
              : s
          )
        );
      }
    },
    [sessions]
  )

  const handleQuerySubmit = useCallback(
    (query: string, attachedCSV?: { name: string; headers: string[]; rows: any[] } | null) => {
      setIsTyping(false)

      if (!user) {
        alert("Connect GitHub first")
        setPhase("auth")
        return
      }
      if (!connection) {
        alert("Connect Starburst / Trino")
        setPhase("connection")
        return
      }
      if (!schemaMetadata || !schemaMetadata.tables || schemaMetadata.tables.length === 0) {
        alert("Choose data sources for AI context before querying")
        setPhase("connection")
        return
      }

      if (phase === "landing") {
        // First query: create session, show thinking, then workspace
        const sessionId = `session-${Date.now()}`
        const newSession: ChatSession = {
          id: sessionId,
          title: generateSessionTitle(query),
          messages: [],
          createdAt: new Date().toISOString(),
        }
        setSessions((prev) => [newSession, ...prev])
        setCurrentSessionId(sessionId)
        setPendingQuery(query)
        setPendingCSV(attachedCSV || null)
        setPhase("thinking")
      } else if (phase === "workspace" && currentSessionId) {
        // Follow-up: append message to current session
        addMessageToSession(currentSessionId, query, attachedCSV)
      }
    },
    [phase, currentSessionId, addMessageToSession, user, connection, schemaMetadata]
  )

  const handleThinkingComplete = useCallback(() => {
    setPhase("workspace")
    setSidebarOpen(true)

    // Now add the first message to the session
    if (currentSessionId && pendingQuery) {
      addMessageToSession(currentSessionId, pendingQuery, pendingCSV)
      setPendingQuery(null)
      setPendingCSV(null)
    }
  }, [currentSessionId, pendingQuery, pendingCSV, addMessageToSession])

  const handleSessionSelect = useCallback(
    (sessionId: string) => {
      setCurrentSessionId(sessionId)

      const selected = sessions.find((s) => s.id === sessionId)
      if (selected && selected.messages && selected.messages.length > 0) {
        setPhase("workspace")
      } else {
        setPhase("landing")
      }
      setSidebarOpen(true)
    },
    [sessions]
  )

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      setSessions((prev) => {
        const updated = prev.filter((s) => s.id !== sessionId)

        if (currentSessionId === sessionId) {
          if (updated.length > 0) {
            const nextActiveId = updated[0].id
            setCurrentSessionId(nextActiveId)
            const nextSess = updated[0]
            if (nextSess.messages && nextSess.messages.length > 0) {
              setPhase("workspace")
            } else {
              setPhase("landing")
            }
          } else {
            setCurrentSessionId(null)
            setPhase("landing")
          }
        }
        return updated
      })
    },
    [currentSessionId]
  )

  const handleNewChat = useCallback(() => {
    const sessionId = `session-${Date.now()}`
    const newSession: ChatSession = {
      id: sessionId,
      title: "",
      messages: [],
      createdAt: new Date().toISOString(),
    }
    setSessions((prev) => [newSession, ...prev])
    setCurrentSessionId(sessionId)
    setPhase("landing")
  }, [])

  const handleFollowUp = useCallback(
    (text: string, actionContext?: QueryContext | null) => {
      if (currentSessionId) {
        addMessageToSession(currentSessionId, text, null, actionContext)
      }
    },
    [currentSessionId, addMessageToSession]
  )

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-background">
      {/* Animated wave background */}
      <AnimatedWave isTyping={isTyping} />

      {/* Thinking transition overlay */}
      <AnimatePresence>
        {phase === "thinking" && (
          <ThinkingTransition onComplete={handleThinkingComplete} />
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait">
        {isOnboardingCompleting ? (
          <motion.div
            key="onboarding-loading"
            className="flex h-screen flex-col items-center justify-center gap-4 bg-background z-50 relative"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <div className="relative flex h-16 w-16 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/20 opacity-75" />
              <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary/20 border-t-primary" />
            </div>
            <h2 className="text-sm font-light tracking-widest text-muted-foreground uppercase animate-pulse">
              Validating active connection & discovering schema...
            </h2>
          </motion.div>
        ) : phase === "loading" ? (
          <motion.div
            key="loading"
            className="flex h-screen flex-col items-center justify-center gap-4 bg-background"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <div className="relative flex h-16 w-16 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/20 opacity-75" />
              <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary/20 border-t-primary" />
            </div>
            <h2 className="text-sm font-light tracking-widest text-muted-foreground uppercase animate-pulse">
              Initializing SkyQuery...
            </h2>
          </motion.div>
        ) : phase === "auth" ? (
          <AuthGate
            key="auth"
            onLogin={() => {
              sessionStorage.setItem("just_authorized_github", "true");
              window.location.href = getGithubLoginUrl();
            }}
          />
        ) : phase === "connection" ? (
          <ConnectionSetup
            key="connection"
            initialConnection={connection}
            onTest={testConnection}
            onConnect={fullConnect}
            onDiscoverSources={discoverSources}
            onSaveSelectedSources={saveSelectedSources}
            onRefreshSelectedContext={refreshSelectedContext}
            onComplete={async () => {
              setIsOnboardingCompleting(true);
              try {
                // Verify active connection is saved and correct
                const conn = await getActiveConnection();
                if (!conn || !conn.is_active) {
                  alert("No active database connection found. Please enter configuration details, run Test Connection, then Connect & Save.");
                  setIsOnboardingCompleting(false);
                  setPhase("connection");
                  return;
                }
                setConnection(conn);

                // Verify selected schema metadata tables have been fetched successfully
                const meta = await getMetadataSchema();
                if (!meta || !meta.tables || meta.tables.length === 0) {
                  alert("No selected AI schema context found. Please choose data sources for AI context.");
                  setIsOnboardingCompleting(false);
                  setPhase("connection");
                  return;
                }
                setSchemaMetadata(meta);

                // Clear the fresh auth flag so it doesn't get stuck on subsequent page refreshes!
                sessionStorage.removeItem("just_authorized_github");

                // Check for pending share query!
                const pendingShare = sessionStorage.getItem("pending_share_query");
                if (pendingShare) {
                  sessionStorage.removeItem("pending_share_query");
                  const sessionId = `session-${Date.now()}`
                  const newSession: ChatSession = {
                    id: sessionId,
                    title: generateSessionTitle(pendingShare),
                    messages: [],
                    createdAt: new Date().toISOString(),
                  }
                  setSessions((prev) => [newSession, ...prev])
                  setCurrentSessionId(sessionId)
                  setPendingQuery(pendingShare)
                  setPhase("thinking");
                } else {
                  // Onboarding connection verified and completed successfully
                  setPhase("landing");
                }
              } catch (error) {
                console.error("Connection onboarding verification error:", error);
                alert("An error occurred while validating the connection and loading metadata schema. Please configure again.");
                setPhase("connection");
              } finally {
                setIsOnboardingCompleting(false);
              }
            }}
          />
        ) : (phase === "landing" || phase === "workspace") ? (
          <motion.div
            key="main-app"
            className="relative z-10 flex h-screen flex-col"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4 }}
          >
            {/* Top bar â€” shifts right when sidebar opens */}
            <motion.header
              className="relative z-20 flex items-center justify-between border-b border-border/40 bg-background/80 px-4 py-3 backdrop-blur-xl transition-all duration-300"
              style={{ marginLeft: sidebarOpen ? "288px" : "0" }}
              initial={{ y: -40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.35, delay: 0.05 }}
            >
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setSidebarOpen(!sidebarOpen)}
                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground cursor-pointer"
                  aria-label="Toggle sidebar"
                >
                  <PanelLeft className="h-5 w-5" />
                </button>
                <button
                  onClick={() => setPhase("landing")}
                  className="focus:outline-none cursor-pointer"
                  title="Return to landing page"
                >
                  <SkyQueryLogo size="sm" />
                </button>
                {/* Connection badge */}
                <div className="flex items-center gap-1.5 rounded-full bg-secondary/40 px-3 py-1 text-[11px] text-muted-foreground/70 cursor-pointer" onClick={() => setPhase("connection")}>
                  <span className="relative flex h-2 w-2">
                    <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${connection ? "bg-[#10b981]" : "bg-red-500"} opacity-75`} />
                    <span className={`relative inline-flex h-2 w-2 rounded-full ${connection ? "bg-[#10b981]" : "bg-red-500"}`} />
                  </span>
                  <span className="hidden sm:inline">{connection ? `${connection.host}:${connection.port}` : "No Connection"}</span>
                  <span className="text-muted-foreground/30 hidden sm:inline">&#183;</span>
                  <span className="hidden sm:inline">{connection ? `${connection.catalog}.${connection.schema_name}` : "Setup needed"}</span>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {/* Via GitHub Copilot label */}
                <span className="hidden text-xs text-muted-foreground/50 sm:inline">
                  via GitHub Copilot
                </span>
                {/* Appearance toggle */}
                <ThemeToggle />
                {/* User avatar */}
                {user && (
                  <div className="relative">
                    <button
                      onClick={() => setAvatarMenuOpen(!avatarMenuOpen)}
                      className="flex h-7 w-7 items-center justify-center rounded-full overflow-hidden bg-secondary/60 text-xs font-semibold text-muted-foreground hover:ring-2 hover:ring-primary/50 transition-all focus:outline-none cursor-pointer"
                    >
                      <img src={user.avatar_url || "https://github.com/ghost.png"} alt={user.username} className="h-full w-full object-cover" />
                    </button>
                    {avatarMenuOpen && (
                      <>
                        <div
                          className="fixed inset-0 z-40"
                          onClick={() => setAvatarMenuOpen(false)}
                        />
                        <div className="absolute right-0 mt-2 w-48 rounded-lg border border-border bg-popover p-1 shadow-lg z-50 animate-in fade-in slide-in-from-top-1 duration-100">
                          <div className="px-2.5 py-1.5 text-xs font-semibold text-muted-foreground">
                            Signed in as
                            <div className="text-foreground truncate font-normal mt-0.5">{user.username}</div>
                          </div>
                          <div className="h-px bg-border my-1" />
                          <button
                            onClick={() => {
                              setAvatarMenuOpen(false);
                              handleLogout();
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            Logout
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </motion.header>

            {/* Sidebar */}
            <ChatSidebar
              isOpen={sidebarOpen}
              onClose={() => setSidebarOpen(false)}
              sessions={sessions}
              activeSessionId={currentSessionId || undefined}
              onSelectSession={handleSessionSelect}
              onDeleteSession={handleDeleteSession}
              onNewChat={handleNewChat}
              user={user}
              onLogout={handleLogout}
              connectionStatus={connection ? "connected" : "disconnected"}
              activeCatalogSchema={connection ? `${connection.catalog}.${connection.schema_name}` : ""}
              schemaTables={schemaMetadata?.tables || []}
              onRefreshMetadata={handleRefreshMetadata}
              isRefreshingMetadata={isRefreshingMetadata}
              onDisconnectDB={handleDisconnectDB}
            />

            {/* Main content area */}
            <div
              className="flex flex-1 flex-col overflow-hidden transition-all duration-300"
              style={{ marginLeft: sidebarOpen ? "288px" : "0" }}
            >
              {phase === "landing" || !currentSession ? (
                <div className="flex-1 overflow-y-auto">
                  <LandingHero
                    schemaMetadata={schemaMetadata}
                    onSubmit={handleQuerySubmit}
                    onTypingChange={setIsTyping}
                    sessions={sessions}
                    onSelectSession={handleSessionSelect}
                  />
                </div>
              ) : (
                <>
                  <div className="flex-1 overflow-y-auto">
                    <ChatWorkspace
                      messages={currentSession?.messages || []}
                      onFollowUp={handleFollowUp}
                      schemaMetadata={schemaMetadata}
                      sessionId={currentSessionId || ""}
                      onRefreshQuery={handleRefreshQuery}
                    />
                  </div>
                  <ChatInputBar 
                    onSubmit={handleQuerySubmit} 
                    isLoading={currentSession?.messages.some(m => m.isLoading)} 
                  />
                </>
              )}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}




