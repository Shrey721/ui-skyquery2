"use client"

import { useState, useCallback, useEffect } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { PanelLeft } from "lucide-react"
import { AnimatedWave } from "@/components/animated-wave"
import { LandingHero } from "@/components/landing-hero"
import { ChatSidebar } from "@/components/chat-sidebar"
import { ChatWorkspace } from "@/components/chat-workspace"
import { ChatInputBar } from "@/components/chat-input-bar"
import { ThinkingTransition } from "@/components/thinking-transition"
import { pickMockResponse } from "@/lib/mock-data"
import { executeQuery, getCurrentUser, getGithubLoginUrl, logoutUser, getActiveConnection, getMetadataSchema, testConnection, fullConnect, discoverMetadata } from "@/lib/api"
import { SkyQueryLogo } from "@/components/skyquery-logo"
import { ThemeToggle } from "@/components/theme-toggle"
import { AuthGate } from "@/components/auth-gate"
import { ConnectionSetup } from "@/components/connection-setup"
import type { MockResponse } from "@/lib/mock-data"


export interface ChatMessage {
  id: string
  query: string
  response: MockResponse | null
  timestamp: string
  isLoading: boolean
}

export interface ChatSession {
  id: string
  title: string
  messages: ChatMessage[]
  createdAt: string
}

type AppPhase = "loading" | "auth" | "connection" | "landing" | "thinking" | "workspace"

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

  const currentSession = sessions.find((s) => s.id === currentSessionId) || null

  // Fetch initial state
  useEffect(() => {
    async function loadInitialState() {
      console.log("Checking auth...");
      try {
        const u = await getCurrentUser();
        if (!u) {
          console.log("Unauthenticated, showing AuthGate");
          setPhase("auth");
          return;
        }
        console.log("Authenticated user found", u);
        setUser(u);

        const conn = await getActiveConnection();
        if (!conn || !conn.is_active) {
          setPhase("connection");
          return;
        }
        setConnection(conn);

        const meta = await getMetadataSchema();
        if (!meta || !meta.tables || meta.tables.length === 0) {
          setPhase("connection");
          return;
        }
        setSchemaMetadata(meta);

        setPhase("landing");
      } catch (e) {
        console.error("Error during initial state load:", e);
        setPhase("auth");
      }
    }
    loadInitialState();
  }, []);

  const handleLogout = async () => {
    await logoutUser();
    setUser(null);
    setConnection(null);
    setSchemaMetadata(null);
    setPhase("auth");
  };

  const handleRefreshMetadata = async () => {
    try {
      const meta = await discoverMetadata();
      setSchemaMetadata(meta);
    } catch (e) {
      console.error("Failed to refresh metadata", e);
    }
  };

  const addMessageToSession = useCallback(
    (sessionId: string, query: string) => {
      const messageId = `msg-${Date.now()}`
      const newMessage: ChatMessage = {
        id: messageId,
        query,
        response: null,
        timestamp: new Date().toISOString(),
        isLoading: true,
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
        try {
          const apiResponse = await executeQuery(query, sessionId);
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
        } catch (error) {
          console.error("Backend failed, using mock data:", error);
          const mockResponse = pickMockResponse(query);
          (mockResponse as any).isMockFallback = true;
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
        }
      };

      runQuery();
    },
    []
  )

  const handleQuerySubmit = useCallback(
    (query: string) => {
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
        alert("Discover schema before querying")
        setPhase("connection")
        return
      }

      if (phase === "landing") {
        // First query: create session, show thinking, then workspace
        const sessionId = `session-${Date.now()}`
        const newSession: ChatSession = {
          id: sessionId,
          title: query,
          messages: [],
          createdAt: new Date().toISOString(),
        }
        setSessions((prev) => [newSession, ...prev])
        setCurrentSessionId(sessionId)
        setPendingQuery(query)
        setPhase("thinking")
      } else if (phase === "workspace" && currentSessionId) {
        // Follow-up: append message to current session
        addMessageToSession(currentSessionId, query)
      }
    },
    [phase, currentSessionId, addMessageToSession]
  )

  const handleThinkingComplete = useCallback(() => {
    setPhase("workspace")
    setSidebarOpen(true)

    // Now add the first message to the session
    if (currentSessionId && pendingQuery) {
      addMessageToSession(currentSessionId, pendingQuery)
      setPendingQuery(null)
    }
  }, [currentSessionId, pendingQuery, addMessageToSession])

  const handleSessionSelect = useCallback(
    (sessionId: string) => {
      setCurrentSessionId(sessionId)
    },
    []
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
  }, [])

  const handleFollowUp = useCallback(
    (text: string) => {
      if (currentSessionId) {
        addMessageToSession(currentSessionId, text)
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
        {phase === "loading" ? (
          <div key="loading" className="flex h-screen items-center justify-center">
            <span className="text-muted-foreground">Loading...</span>
          </div>
        ) : phase === "auth" ? (
          <AuthGate key="auth" onLogin={() => window.location.href = getGithubLoginUrl()} />
        ) : phase === "connection" ? (
          <ConnectionSetup 
            key="connection"
            onTest={testConnection} 
            onConnect={fullConnect}
            onComplete={async () => {
              const meta = await getMetadataSchema();
              setSchemaMetadata(meta);
              const conn = await getActiveConnection();
              setConnection(conn);
              setPhase("landing");
            }}
          />
        ) : phase === "landing" ? (
          <LandingHero
            key="landing"
            onSubmit={handleQuerySubmit}
            onTypingChange={setIsTyping}
          />
        ) : phase === "workspace" ? (
          <motion.div
            key="workspace"
            className="relative z-10 flex h-screen flex-col"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4 }}
          >
            {/* Top bar — shifts right when sidebar opens */}
            <motion.header
              className="flex items-center justify-between border-b border-border/40 bg-background/80 px-4 py-3 backdrop-blur-xl transition-all duration-300"
              style={{ marginLeft: sidebarOpen ? "288px" : "0" }}
              initial={{ y: -40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.35, delay: 0.05 }}
            >
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setSidebarOpen(!sidebarOpen)}
                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  aria-label="Toggle sidebar"
                >
                  <PanelLeft className="h-5 w-5" />
                </button>
                <SkyQueryLogo size="sm" />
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
                  <div className="flex h-7 w-7 items-center justify-center rounded-full overflow-hidden bg-secondary/60 text-xs font-semibold text-muted-foreground">
                    <img src={user.avatar_url || "https://github.com/ghost.png"} alt={user.username} className="h-full w-full object-cover" />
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
              onNewChat={handleNewChat}
              user={user}
              onLogout={handleLogout}
              connectionStatus={connection ? "connected" : "disconnected"}
              activeCatalogSchema={connection ? `${connection.catalog}.${connection.schema_name}` : ""}
              schemaTables={schemaMetadata?.tables?.map((t: any) => t.table_name) || []}
              onRefreshMetadata={handleRefreshMetadata}
            />

            {/* Main content area */}
            <div
              className="flex flex-1 flex-col overflow-hidden transition-all duration-300"
              style={{ marginLeft: sidebarOpen ? "288px" : "0" }}
            >
              <div className="flex-1 overflow-y-auto">
                <ChatWorkspace
                  messages={currentSession?.messages || []}
                  onFollowUp={handleFollowUp}
                />
              </div>
              <ChatInputBar onSubmit={handleQuerySubmit} />
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Debug Badges */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 rounded-lg border border-white/10 bg-black/60 p-3 backdrop-blur-md">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-white/40">Status Check</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${user ? "bg-[#10b981]" : "bg-red-500"}`} />
            <span className="text-xs text-white/80">Authenticated</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${connection ? "bg-[#10b981]" : "bg-red-500"}`} />
            <span className="text-xs text-white/80">Trino Connected</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${schemaMetadata && schemaMetadata.tables && schemaMetadata.tables.length > 0 ? "bg-[#10b981]" : "bg-red-500"}`} />
            <span className="text-xs text-white/80">Schema Loaded</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${connection && schemaMetadata && schemaMetadata.tables && schemaMetadata.tables.length > 0 ? "bg-[#10b981]" : "bg-yellow-500 animate-pulse"}`} />
            <span className="text-xs text-white/80 font-medium">
              {connection && schemaMetadata && schemaMetadata.tables && schemaMetadata.tables.length > 0 ? "Live Backend" : "Mock Mode"}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
