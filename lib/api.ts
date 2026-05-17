import { MockResponse } from "./mock-data";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL
  ? `${process.env.NEXT_PUBLIC_API_BASE_URL}/api/v1`
  : "http://localhost:8000/api/v1";

const QUERY_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000";

async function fetchWithHandler(url: string, options: RequestInit = {}) {
  const response = await fetch(url, {
    credentials: "include",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const detail = data?.detail;
    if (detail && typeof detail === 'object') {
      const error: any = new Error(detail.message || `HTTP Error ${response.status}`);
      error.steps = detail.steps || [];
      error.schemas = detail.schemas || [];
      throw error;
    }
    const errorMsg = detail || `HTTP Error ${response.status}`;
    throw new Error(errorMsg);
  }
  return data;
}

export async function executeQuery(
  question: string,
  sessionId?: string,
  csvContext?: { name: string; headers: string[]; rows: any[] } | null
): Promise<MockResponse> {
  const body: any = { question };
  if (csvContext) {
    body.csvContext = {
      name: csvContext.name,
      headers: csvContext.headers,
      rowCount: csvContext.rows.length
    };
  }

  const response = await fetch(`${QUERY_BASE_URL}/query`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();

  return adaptBackendResponse(data);
}

// --- Auth API ---
export async function getCurrentUser() {
  try {
    return await fetchWithHandler(`${API_BASE_URL}/auth/me`);
  } catch (e: any) {
    return null;
  }
}

export async function logoutUser() {
  return fetchWithHandler(`${API_BASE_URL}/auth/logout`, { method: "POST" });
}

export function getGithubLoginUrl() {
  return `${API_BASE_URL}/auth/github/login`;
}

// --- Connection API ---
export async function getActiveConnection() {
  try {
    return await fetchWithHandler(`${API_BASE_URL}/connections/active-connection`);
  } catch (e: any) {
    return null;
  }
}

export async function testConnection(params: any) {
  return fetchWithHandler(`${API_BASE_URL}/connections/test-connection`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export async function saveConnection(params: any) {
  return fetchWithHandler(`${API_BASE_URL}/connections/save-connection`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export async function fullConnect(params: any) {
  return fetchWithHandler(`${API_BASE_URL}/connections/connect`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export async function disconnectConnection() {
  return fetchWithHandler(`${API_BASE_URL}/connections/disconnect`, {
    method: "POST",
  });
}

// --- Metadata API ---
export async function getMetadataSchema() {
  try {
    return await fetchWithHandler(`${API_BASE_URL}/metadata/schema`);
  } catch (e: any) {
    return null;
  }
}

export async function discoverMetadata() {
  return fetchWithHandler(`${API_BASE_URL}/metadata/discover`, {
    method: "POST",
  });
}


function adaptBackendResponse(backendData: any): MockResponse {
  // Extract rows and preview if any
  const rows: any[] = backendData?.execution?.rows || backendData?.execution?.preview || [];

  // Extract table headers dynamically from the first row
  const tableHeaders = rows.length > 0 ? Object.keys(rows[0]) : [];

  // Map table rows to array of cell strings
  const tableRows = rows.map((row) => ({
    cells: tableHeaders.map((header) => String(row[header])),
  }));

  // Handle summary which might be a string or an object depending on backend
  let summaryText = "Query execution successful.";
  if (typeof backendData?.summary === 'string') {
    summaryText = backendData.summary;
  } else if (backendData?.summary?.text) {
    summaryText = backendData.summary.text;
  } else if (backendData?.summary?.response) {
    summaryText = backendData.summary.response;
  }

  return {
    summary: summaryText,
    kpis: [
      { label: "Status", value: "Success", sub: "Backend execution" },
      { label: "Rows", value: String(rows.length), sub: "Returned" }
    ],
    chartTitle: "Result Data",
    chartBars: [],
    tableHeaders,
    tableRows,
    sql: backendData?.sql || "-- No SQL returned",
    followUps: ["How can I refine this?", "Export as CSV"],
    rowCount: rows.length,
    resultType: "rows",
    rows,
  };
}
