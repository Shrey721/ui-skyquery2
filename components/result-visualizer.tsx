"use client"

import React, { useMemo, useState, useEffect, useRef } from "react"
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Cell,
} from "recharts"
import { motion } from "framer-motion"
import { BarChart3, LineChart as LineIcon, AlertCircle, Compass, HelpCircle } from "lucide-react"
import dynamic from "next/dynamic"
import { detectGeoCoordinateKeys } from "./geo-map"

const GeoMap = dynamic(() => import("./geo-map").then(m => ({ default: m.GeoMap })), { ssr: false })

// Types matching application response structures
export interface ChartBar {
  label: string
  value: number
  color: "primary" | "accent" | "warning" | "muted"
}

interface ResultVisualizerProps {
  headers: string[]
  rows: any[]
  chartTitle?: string
  userQuery?: string
  isMockFallback?: boolean
  mockChartBars?: ChartBar[]
  rendering?: any
  queryResultId?: string
}

interface InferredViz {
  type: "stat" | "line" | "bar" | "scatter" | "heatmap" | "geo" | "list" | "fallback"
  xAxisKey?: string
  yAxisKeys?: string[]
  subtitle?: string
}

type VizType = "stat" | "line" | "bar" | "scatter" | "heatmap" | "geo" | "list";

// Map mock color keys to theme colors
function getThemeColor(colorKey: string): string {
  switch (colorKey) {
    case "primary":
      return "var(--primary, #06b6d4)"
    case "accent":
      return "var(--accent, #a855f7)"
    case "warning":
      return "#f59e0b"
    case "muted":
      return "rgba(34,211,238,0.25)"
    default:
      return "var(--primary, #06b6d4)"
  }
}

// Clean and parse values to numbers for accurate visualization mapping
export function parseNumericValue(val: any): number | null {
  if (typeof val === "number") return val
  if (typeof val !== "string") return null

  // Remove commas, currency symbols, and percentage signs
  const cleaned = val.replace(/[$,%]/g, "").trim()

  // Check for M or K suffixes (millions or thousands)
  let multiplier = 1
  let finalCleaned = cleaned

  if (cleaned.endsWith("M") || cleaned.endsWith("m")) {
    multiplier = 1000000
    finalCleaned = cleaned.slice(0, -1)
  } else if (cleaned.endsWith("K") || cleaned.endsWith("k")) {
    multiplier = 1000
    finalCleaned = cleaned.slice(0, -1)
  }

  const num = Number(finalCleaned)
  if (!isNaN(num) && finalCleaned !== "") {
    return num * multiplier
  }
  return null
}

// Helper to identify coordinate headers
const isGeoColumn = (header: string): boolean => {
  const hLower = header.toLowerCase()
  return hLower === "lat" ||
    hLower === "lon" ||
    hLower === "lng" ||
    hLower.includes("latitude") ||
    hLower.includes("longitude") ||
    hLower.includes("geom") ||
    hLower.includes("coordinate")
}

// Parse user query to extract specific visualization intent
export function parseUserIntent(userQuery: string): VizType | "table" | null {
  const q = userQuery.toLowerCase()
  if (q.includes("line") || q.includes("trend") || q.includes("time series")) return "line";
  if (q.includes("bar") || q.includes("column") || q.includes("histogram")) return "bar";
  if (q.includes("scatter") || q.includes("correlation") || q.includes("versus") || q.includes("vs ")) return "scatter";
  if (q.includes("heatmap") || q.includes("grid map") || q.includes("matrix") || q.includes("heat")) return "heatmap";
  if (q.includes("map") || q.includes("geo") || q.includes("location") || q.includes("coordinate") || q.includes("lat") || q.includes("lon")) return "geo";
  if (q.includes("stat") || q.includes("kpi") || q.includes("card") || q.includes("summary")) return "stat";
  if (q.includes("table") || q.includes("raw") || q.includes("rows") || q.includes("records")) return "table";
  return null;
}

// Smart type inference engine inspecting values, naming conventions, and shapes
export function inferVisualization(headers: string[], rows: any[]): InferredViz {
  const rowCount = rows.length

  if (rowCount === 0) {
    return { type: "fallback", subtitle: "No data returned." }
  }

  // Selector Rule 1: Geospatial Coordinates Detection
  const geoDetection = detectGeoCoordinateKeys(rows, headers)
  if (((geoDetection.latKey && geoDetection.lonKey) || geoDetection.geometryKey) && geoDetection.confidence >= 0.6) {
    return {
      type: "geo",
      xAxisKey: geoDetection.latKey || geoDetection.geometryKey || undefined,
      yAxisKeys: geoDetection.lonKey ? [geoDetection.lonKey] : [],
      subtitle: `${geoDetection.reason}: ${geoDetection.latKey || geoDetection.geometryKey} / ${geoDetection.lonKey || "geometry"}`,
    }
  }

  // Selector Rule 2: Single-Row Aggregates
  if (rowCount === 1) {
    return { type: "stat" }
  }

  // Helper to check if string matches date patterns
  const isDateString = (val: any): boolean => {
    if (typeof val !== "string") return false
    if (!isNaN(Number(val))) return false

    const dateRegexes = [
      /^\d{4}-\d{2}-\d{2}$/,
      /^\d{2}:\d{2}(:\d{2})?$/,
      /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/,
      /^[A-Za-z]{3}\s\d{1,2}$/,
      /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/i,
      /^(January|February|March|April|May|June|July|August|September|October|November|December)$/i,
    ]

    if (dateRegexes.some(rx => rx.test(val))) return true

    const parsed = Date.parse(val)
    return !isNaN(parsed) && val.length > 4
  }

  // Inspect each column's type across all rows
  const colTypes: Record<string, "datetime" | "numeric" | "categorical" | "unknown"> = {}
  const colCardinalities: Record<string, number> = {}

  headers.forEach(header => {
    const nonNullValues = rows
      .map(r => r[header])
      .filter(v => v !== null && v !== undefined && v !== "")

    if (nonNullValues.length === 0) {
      colTypes[header] = "unknown"
      colCardinalities[header] = 0
      return
    }

    const uniqueVals = new Set(nonNullValues)
    colCardinalities[header] = uniqueVals.size

    const hLower = header.toLowerCase()
    const isDateName = hLower.includes("date") ||
      hLower.includes("time") ||
      hLower.includes("hour") ||
      hLower.includes("day") ||
      hLower.includes("timestamp") ||
      hLower.includes("dt") ||
      hLower.includes("epoch") ||
      hLower.includes("year") ||
      hLower.includes("month") ||
      hLower.includes("week")

    const dateMatches = nonNullValues.filter(v => isDateString(v)).length
    const isDateVal = dateMatches / nonNullValues.length > 0.6

    if (isDateName || isDateVal) {
      colTypes[header] = "datetime"
      return
    }

    const numericMatches = nonNullValues.filter(v => parseNumericValue(v) !== null).length
    const isNumericVal = numericMatches / nonNullValues.length > 0.8

    if (isNumericVal) {
      if ((hLower.includes("id") || hLower.includes("year") || hLower.includes("month") || hLower.includes("code")) && uniqueVals.size <= 5) {
        colTypes[header] = "categorical"
      } else {
        colTypes[header] = "numeric"
      }
      return
    }

    colTypes[header] = "categorical"
  })

  const datetimeCols = headers.filter(h => colTypes[h] === "datetime")
  const numericCols = headers.filter(h => colTypes[h] === "numeric")
  const categoricalCols = headers.filter(h => colTypes[h] === "categorical")

  // Selector Rule 3: 2 Categorical + 1 Numeric/Count -> Heatmap
  if (categoricalCols.length >= 2 && numericCols.length >= 1) {
    return {
      type: "heatmap",
      xAxisKey: categoricalCols[0],
      yAxisKeys: [categoricalCols[1], numericCols[0]],
    }
  }

  // Selector Rule 4: Date/Time + Numeric -> Line
  if (datetimeCols.length > 0 && numericCols.length > 0) {
    return {
      type: "line",
      xAxisKey: datetimeCols[0],
      yAxisKeys: numericCols.slice(0, 3),
    }
  }

  // Selector Rule 5: 2 Numeric -> Scatter
  if (numericCols.length >= 2) {
    return {
      type: "scatter",
      xAxisKey: numericCols[0],
      yAxisKeys: [numericCols[1]],
    }
  }

  // Selector Rule 6: Categorical + Numeric -> Bar
  if (categoricalCols.length > 0 && numericCols.length > 0) {
    return {
      type: "bar",
      xAxisKey: categoricalCols[0],
      yAxisKeys: [numericCols[0]],
    }
  }

  // Fallback to any non-numeric column if no categorical found but numeric exists
  const remainingCols = headers.filter(h => colTypes[h] !== "numeric")
  if (remainingCols.length > 0 && numericCols.length > 0) {
    return {
      type: "bar",
      xAxisKey: remainingCols[0],
      yAxisKeys: [numericCols[0]],
    }
  }

  // Selector Rule 7: Categorical Columns with No Numeric Measures -> List/Card view
  if (categoricalCols.length > 0) {
    return {
      type: "list",
      xAxisKey: categoricalCols[0],
      subtitle: `Displaying distinct values for ${categoricalCols[0]}`
    }
  }

  return {
    type: "fallback",
    subtitle: "This dataset could not be automatically converted into a chart. Please view the 'Table' tab to inspect the raw records."
  }
}

// Compute all compatible layouts for front-end switching
export function getCompatibleVisualizations(headers: string[], rows: any[]): VizType[] {
  const rowCount = rows.length
  if (rowCount === 0) return []

  const list: VizType[] = []

  // 1. Stat Cards
  if (rowCount >= 1) {
    list.push("stat")
  }

  const geoDetection = detectGeoCoordinateKeys(rows, headers)
  if (((geoDetection.latKey && geoDetection.lonKey) || geoDetection.geometryKey) && geoDetection.confidence >= 0.6) {
    list.push("geo")
  }

  // Clean and parse numerical values to check active column classifications
  const cleanedRows = rows.map((r) => {
    const cleaned: any = { ...r }
    headers.forEach(h => {
      const val = r[h]
      if (val !== undefined && val !== null) {
        const num = parseNumericValue(val)
        if (num !== null) {
          cleaned[h] = num
        }
      }
    })
    return cleaned
  })

  // Inspect each column's type across all rows
  const colTypes: Record<string, "datetime" | "numeric" | "categorical" | "unknown"> = {}
  const isDateString = (val: any): boolean => {
    if (typeof val !== "string") return false
    if (!isNaN(Number(val))) return false

    const dateRegexes = [
      /^\d{4}-\d{2}-\d{2}$/,
      /^\d{2}:\d{2}(:\d{2})?$/,
      /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/,
      /^[A-Za-z]{3}\s\d{1,2}$/,
      /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/i,
      /^(January|February|March|April|May|June|July|August|September|October|November|December)$/i,
    ]
    if (dateRegexes.some(rx => rx.test(val))) return true
    const parsed = Date.parse(val)
    return !isNaN(parsed) && val.length > 4
  }

  headers.forEach(header => {
    const nonNullValues = cleanedRows
      .map(r => r[header])
      .filter(v => v !== null && v !== undefined && v !== "")

    if (nonNullValues.length === 0) {
      colTypes[header] = "unknown"
      return
    }

    const uniqueVals = new Set(nonNullValues)
    const hLower = header.toLowerCase()
    const isDateName = hLower.includes("date") || hLower.includes("time") || hLower.includes("hour") || hLower.includes("day") || hLower.includes("timestamp") || hLower.includes("dt") || hLower.includes("epoch") || hLower.includes("year") || hLower.includes("month") || hLower.includes("week")
    const dateMatches = nonNullValues.filter(v => isDateString(v)).length
    const isDateVal = dateMatches / nonNullValues.length > 0.6

    if (isDateName || isDateVal) {
      colTypes[header] = "datetime"
      return
    }

    const numericMatches = nonNullValues.filter(v => parseNumericValue(v) !== null).length
    const isNumericVal = numericMatches / nonNullValues.length > 0.8

    if (isNumericVal) {
      if ((hLower.includes("id") || hLower.includes("year") || hLower.includes("month") || hLower.includes("code")) && uniqueVals.size <= 5) {
        colTypes[header] = "categorical"
      } else {
        colTypes[header] = "numeric"
      }
      return
    }
    colTypes[header] = "categorical"
  })

  const datetimeCols = headers.filter(h => colTypes[h] === "datetime")
  const numericCols = headers.filter(h => colTypes[h] === "numeric")
  const categoricalCols = headers.filter(h => colTypes[h] === "categorical")

  // Heatmap check: 2 categorical + 1 numeric
  if (categoricalCols.length >= 2 && numericCols.length >= 1) {
    list.push("heatmap")
  }

  // Line check: datetime + numeric
  if (datetimeCols.length > 0 && numericCols.length > 0) {
    list.push("line")
  }

  // Scatter check: 2 numeric
  if (numericCols.length >= 2) {
    list.push("scatter")
  }

  // Bar check: categorical + numeric
  if ((categoricalCols.length > 0 || headers.filter(h => colTypes[h] !== "numeric").length > 0) && numericCols.length > 0) {
    list.push("bar")
  }

  // List/Card view compatibility check
  if (categoricalCols.length > 0) {
    list.push("list")
  }

  return list
}

// Gorgeous dark custom tooltip
const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="rounded-xl border border-border/50 bg-card/95 p-3.5 shadow-xl backdrop-blur-md">
        <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">{label}</p>
        <div className="space-y-1">
          {payload.map((entry: any, index: number) => (
            <div key={index} className="flex items-center gap-4 justify-between text-xs">
              <span className="flex items-center gap-1.5 text-foreground/80">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: entry.color || entry.fill }}
                />
                {entry.name}
              </span>
              <span className="font-bold text-foreground">
                {typeof entry.value === 'number' ? entry.value.toLocaleString() : entry.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    )
  }
  return null
}

export function ResultVisualizer({
  headers,
  rows,
  chartTitle,
  userQuery,
  isMockFallback = false,
  mockChartBars = [],
  rendering,
  queryResultId,
}: ResultVisualizerProps) {
  const [mounted, setMounted] = useState(false)
  const [selectedOverride, setSelectedOverride] = useState<VizType | null>(null)
  const [geoMode, setGeoMode] = useState<"query" | "live">("query")
  const [userManuallySelectedGeoLayer, setUserManuallySelectedGeoLayer] = useState(false)
  const userManuallySelectedGeoLayerRef = useRef(false)
  const lastAutoGeoResultRef = useRef<string | null>(null)

  useEffect(() => {
    setMounted(true)
  }, [])

  // Reset override selection when result dataset updates
  useEffect(() => {
    setSelectedOverride(null)
  }, [rows])

  // Process and clean raw data
  const { data, subtitle, viz } = useMemo(() => {
    // If mock fallback is active and we have direct mock chart data, let's use it for exact representation
    if (isMockFallback && mockChartBars && mockChartBars.length > 0) {
      const formattedMock = mockChartBars.map(b => ({
        name: b.label,
        value: b.value,
        rawColor: b.color,
      }))
      return {
        data: formattedMock,
        subtitle: undefined,
        viz: {
          type: "bar" as const,
          xAxisKey: "name",
          yAxisKeys: ["value"],
        }
      }
    }

    if (!rows || rows.length === 0) {
      return { data: [], subtitle: undefined, viz: { type: "fallback" as const } }
    }

    // Clean and parse numerical values
    const cleanedRows = rows.map((r, idx) => {
      const cleaned: any = { ...r, __row_index: idx }
      headers.forEach(h => {
        const val = r[h]
        if (val !== undefined && val !== null) {
          const num = parseNumericValue(val)
          if (num !== null) {
            cleaned[h] = num
          }
        }
      })
      return cleaned
    })

    const inferred = inferVisualization(headers, cleanedRows)

    // Apply high-cardinality optimization (Top 10 slicing for bar charts)
    if (inferred.type === "bar" && inferred.xAxisKey && inferred.yAxisKeys && inferred.yAxisKeys[0]) {
      const yKey = inferred.yAxisKeys[0]
      if (cleanedRows.length > 12) {
        const sorted = [...cleanedRows].sort((a, b) => {
          const valA = Number(a[yKey]) || 0
          const valB = Number(b[yKey]) || 0
          return valB - valA
        })
        return {
          data: sorted.slice(0, 10),
          subtitle: `Showing top 10 items sorted by ${yKey}`,
          viz: inferred
        }
      }
    }

    return { data: cleanedRows, subtitle: undefined, viz: inferred }
  }, [headers, rows, isMockFallback, mockChartBars])

  // Get all compatible visualizations for front-end control toggling
  const compatibleList = useMemo(() => {
    return getCompatibleVisualizations(headers, rows)
  }, [headers, rows])

  const geoDetection = useMemo(() => detectGeoCoordinateKeys(rows, headers), [rows, headers])
  const hasGeoPoints = Boolean(((geoDetection.latKey && geoDetection.lonKey) || geoDetection.geometryKey) && geoDetection.confidence >= 0.6)
  const currentQueryResultId = useMemo(() => {
    return queryResultId || `${headers.join("|")}:${rows.length}:${JSON.stringify(rows[0] || {})}`
  }, [queryResultId, headers, rows])

  // Parse user query intent and cross-examine compatibility
  const parsedIntent = useMemo(() => {
    if (!userQuery) return null
    return parseUserIntent(userQuery)
  }, [userQuery])

  const intentIsCompatible = useMemo(() => {
    if (!parsedIntent || parsedIntent === "table") return false
    if (parsedIntent === "geo") return hasGeoPoints
    return compatibleList.includes(parsedIntent)
  }, [parsedIntent, compatibleList, hasGeoPoints])

  const showIntentWarning = useMemo(() => {
    return parsedIntent && parsedIntent !== "table" && !intentIsCompatible
  }, [parsedIntent, intentIsCompatible])

  // The actual render type selected
  const renderType = useMemo(() => {
    // 1. If switcher override is selected, use it
    if (selectedOverride) return selectedOverride;

    // 2. If backend or compatible user query intent is geo and coordinates exist, honor it.
    const renderingView = String(rendering?.primary_view || rendering?.visualization_type || rendering?.selected_chart_mode || "").toLowerCase()
    const backendGeo = renderingView === "geo" || Number(rendering?.geo_confidence || 0) >= 0.75
    if ((backendGeo || parsedIntent === "geo" || viz.type === "geo") && hasGeoPoints) {
      return "geo"
    }

    // 3. If compatible user query intent is present, honor it
    if (parsedIntent && parsedIntent !== "table" && intentIsCompatible) {
      return parsedIntent;
    }

    // 4. Fall back to inferred type
    return viz.type === "fallback" ? "bar" : viz.type;
  }, [selectedOverride, parsedIntent, intentIsCompatible, viz.type, rendering, hasGeoPoints])

  useEffect(() => {
    const selectedBefore = geoMode
    const isNewResult = lastAutoGeoResultRef.current !== currentQueryResultId
    const shouldApply = renderType === "geo" &&
      hasGeoPoints &&
      (isNewResult || lastAutoGeoResultRef.current === null) &&
      !userManuallySelectedGeoLayerRef.current

    let reason = "skipped"
    if (renderType !== "geo") {
      reason = "not_geo_visualization"
    } else if (!hasGeoPoints) {
      reason = "no_geo_points"
    } else if (userManuallySelectedGeoLayerRef.current && !isNewResult) {
      reason = "user_selected_layer_for_current_result"
    } else if (!isNewResult) {
      reason = "already_applied_for_result"
    }

    if (isNewResult) {
      userManuallySelectedGeoLayerRef.current = false
      setUserManuallySelectedGeoLayer(false)
    }

    if (renderType === "geo" && hasGeoPoints && isNewResult) {
      reason = "new_geo_result_default_query_result"
      lastAutoGeoResultRef.current = currentQueryResultId
      setGeoMode("query")
    } else if (shouldApply) {
      reason = "initial_geo_result_default_query_result"
      lastAutoGeoResultRef.current = currentQueryResultId
      setGeoMode("query")
    }

    console.log("autoGeoEffect fired", {
      queryResultId: currentQueryResultId,
      selectedGeoLayerBefore: selectedBefore === "query" ? "query_result" : "live_airspace",
      selectedGeoLayerAfter: shouldApply || (renderType === "geo" && hasGeoPoints && isNewResult) ? "query_result" : (geoMode === "query" ? "query_result" : "live_airspace"),
      userManuallySelectedGeoLayer: userManuallySelectedGeoLayerRef.current,
      reason,
    })
  }, [renderType, hasGeoPoints, currentQueryResultId, geoMode])

  const handleGeoModeChange = (nextMode: "query" | "live") => {
    userManuallySelectedGeoLayerRef.current = true
    setUserManuallySelectedGeoLayer(true)
    setGeoMode(nextMode)
    console.log("Geo layer manually selected", {
      queryResultId: currentQueryResultId,
      selectedGeoLayer: nextMode === "query" ? "query_result" : "live_airspace",
      userManuallySelectedGeoLayer: true,
    })
  }

  useEffect(() => {
    console.log("Visualization diagnostics", {
      visualization_type: renderType,
      selected_default_tab: "chart",
      selected_chart_mode: renderType,
      geo_points_detected: hasGeoPoints ? rows.length : 0,
      query_result_layer_active: renderType === "geo" && geoMode === "query",
      userManuallySelectedGeoLayer,
      geo_detection: geoDetection,
    })
  }, [renderType, hasGeoPoints, rows.length, geoMode, geoDetection, userManuallySelectedGeoLayer])

  // Compute exact coordinates/keys for the rendering type selected
  const activeVizKeys = useMemo(() => {
    // If matches inferred viz type, reuse keys
    if (renderType === viz.type) {
      return {
        xAxisKey: viz.xAxisKey,
        yAxisKeys: viz.yAxisKeys,
      }
    }

    // Otherwise, dynamically find matching keys for chosen renderType
    const cleanedRows = data;
    const colTypes: Record<string, "datetime" | "numeric" | "categorical" | "unknown"> = {}
    const isDateString = (val: any): boolean => {
      if (typeof val !== "string") return false
      if (!isNaN(Number(val))) return false
      const dateRegexes = [
        /^\d{4}-\d{2}-\d{2}$/,
        /^\d{2}:\d{2}(:\d{2})?$/,
        /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/,
        /^[A-Za-z]{3}\s\d{1,2}$/,
        /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/i,
        /^(January|February|March|April|May|June|July|August|September|October|November|December)$/i,
      ]
      if (dateRegexes.some(rx => rx.test(val))) return true
      const parsed = Date.parse(val)
      return !isNaN(parsed) && val.length > 4
    }

    headers.forEach(header => {
      const nonNullValues = cleanedRows
        .map(r => r[header])
        .filter(v => v !== null && v !== undefined && v !== "")

      if (nonNullValues.length === 0) {
        colTypes[header] = "unknown"
        return
      }

      const uniqueVals = new Set(nonNullValues)
      const hLower = header.toLowerCase()
      const isDateName = hLower.includes("date") || hLower.includes("time") || hLower.includes("hour") || hLower.includes("day") || hLower.includes("timestamp") || hLower.includes("dt") || hLower.includes("epoch") || hLower.includes("year") || hLower.includes("month") || hLower.includes("week")
      const dateMatches = nonNullValues.filter(v => isDateString(v)).length
      const isDateVal = dateMatches / nonNullValues.length > 0.6

      if (isDateName || isDateVal) {
        colTypes[header] = "datetime"
        return
      }

      const numericMatches = nonNullValues.filter(v => parseNumericValue(v) !== null).length
      const isNumericVal = numericMatches / nonNullValues.length > 0.8

      if (isNumericVal) {
        if ((hLower.includes("id") || hLower.includes("year") || hLower.includes("month") || hLower.includes("code")) && uniqueVals.size <= 5) {
          colTypes[header] = "categorical"
        } else {
          colTypes[header] = "numeric"
        }
        return
      }
      colTypes[header] = "categorical"
    })

    const datetimeCols = headers.filter(h => colTypes[h] === "datetime")
    const numericCols = headers.filter(h => colTypes[h] === "numeric")
    const categoricalCols = headers.filter(h => colTypes[h] === "categorical")
    const geoCols = headers.filter(isGeoColumn)

    if (renderType === "geo") {
      return {
        xAxisKey: geoDetection.latKey || headers[0],
        yAxisKeys: geoDetection.lonKey ? [geoDetection.lonKey] : [],
      }
    }

    if (renderType === "line") {
      return {
        xAxisKey: datetimeCols[0] || categoricalCols[0] || headers[0],
        yAxisKeys: numericCols.slice(0, 3).length > 0 ? numericCols.slice(0, 3) : [headers[1] || headers[0]],
      }
    }

    if (renderType === "bar") {
      return {
        xAxisKey: categoricalCols[0] || datetimeCols[0] || headers[0],
        yAxisKeys: numericCols.length > 0 ? [numericCols[0]] : [headers[1] || headers[0]],
      }
    }

    if (renderType === "scatter") {
      return {
        xAxisKey: numericCols[0] || headers[0],
        yAxisKeys: numericCols.length > 1 ? [numericCols[1]] : [numericCols[0] || headers[0]],
      }
    }

    if (renderType === "heatmap") {
      return {
        xAxisKey: categoricalCols[0] || headers[0],
        yAxisKeys: [
          categoricalCols[1] || datetimeCols[0] || headers[0],
          numericCols[0] || headers[1] || headers[0],
        ],
      }
    }

    return {
      xAxisKey: undefined,
      yAxisKeys: undefined,
    }
  }, [renderType, viz, headers, data, geoDetection])

  const finalTitle = useMemo(() => {
    if (userQuery) {
      let cleaned = userQuery.trim()
      cleaned = cleaned.replace(/^(show me|show|select|list|display|query|get|find|plot)\s+/i, "")
      if (cleaned.endsWith("?")) {
        cleaned = cleaned.slice(0, -1)
      }
      if (cleaned.length > 0) {
        return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
      }
    }

    if (renderType === "line" && activeVizKeys.xAxisKey && activeVizKeys.yAxisKeys) {
      return `${activeVizKeys.yAxisKeys.join(" & ")} by ${activeVizKeys.xAxisKey}`
    }
    if (renderType === "bar" && activeVizKeys.xAxisKey && activeVizKeys.yAxisKeys) {
      return `${activeVizKeys.yAxisKeys[0]} by ${activeVizKeys.xAxisKey}`
    }
    if (renderType === "scatter" && activeVizKeys.xAxisKey && activeVizKeys.yAxisKeys) {
      return `${activeVizKeys.yAxisKeys[0]} vs ${activeVizKeys.xAxisKey}`
    }
    if (renderType === "heatmap" && activeVizKeys.xAxisKey && activeVizKeys.yAxisKeys) {
      return `${activeVizKeys.yAxisKeys[1]} Grid map`
    }
    if (renderType === "stat") {
      return "Key Aggregates"
    }

    return chartTitle || "Result Visualization"
  }, [userQuery, renderType, activeVizKeys, chartTitle])

  const allSwitchers: { type: VizType; label: string }[] = [
    { type: "bar", label: "Bar" },
    { type: "line", label: "Line" },
    { type: "scatter", label: "Scatter" },
    { type: "heatmap", label: "Heatmap" },
    { type: "geo", label: "Geo" },
    { type: "stat", label: "Stat" },
    { type: "list", label: "List" },
  ]

  if (!mounted) {
    return <div className="h-48 w-full animate-pulse rounded-xl bg-secondary/15" />
  }

  // Fallback state if result shape has no compatible types and auto-inference fails
  if (viz.type === "fallback" && !selectedOverride) {
    return (
      <motion.div
        className="flex flex-col items-center justify-center gap-3 py-10 px-6 text-center border border-border/40 rounded-xl bg-secondary/10"
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.3 }}
      >
        <AlertCircle className="h-8 w-8 text-muted-foreground/40 animate-pulse" />
        <h3 className="text-sm font-semibold text-foreground/80 uppercase tracking-wide">No chartable structure detected, view table</h3>
        <p className="text-xs text-muted-foreground max-w-sm leading-relaxed">
          {viz.subtitle || "This dataset could not be automatically converted into a chart. Please select the table tab above to view the raw records."}
        </p>
      </motion.div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Intent fallback notification */}
      {showIntentWarning && (
        <div className="rounded-lg border border-yellow-500/20 bg-yellow-500/5 p-2 text-[10px] text-yellow-500/90 leading-normal flex items-start gap-1.5">
          <AlertCircle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5 animate-pulse" />
          <span>
            Requested <strong>{parsedIntent} chart</strong> was not compatible with this result shape, so Auto selected <strong>{viz.type} chart</strong> instead.
          </span>
        </div>
      )}

      {/* Graph Switcher Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/20 pb-3">
        <div className="flex flex-wrap items-center gap-1 bg-secondary/15 rounded-lg p-1 border border-border/20 select-none">
          <button
            onClick={() => setSelectedOverride(null)}
            className={`rounded px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider transition-all duration-200 cursor-pointer ${selectedOverride === null
                ? "bg-primary text-primary-foreground shadow"
                : "text-muted-foreground hover:bg-secondary/35 hover:text-foreground"
              }`}
          >
            Auto ({viz.type === "fallback" ? "bar" : viz.type})
          </button>
          {allSwitchers.map((item) => {
            const isCompatible = compatibleList.includes(item.type)
            const isActive = selectedOverride === item.type || (selectedOverride === null && renderType === item.type)
            return (
              <button
                key={item.type}
                disabled={!isCompatible}
                onClick={() => setSelectedOverride(item.type)}
                className={`rounded px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider transition-all duration-200 ${isActive
                    ? "bg-primary text-primary-foreground shadow cursor-pointer"
                    : isCompatible
                      ? "text-muted-foreground hover:bg-secondary/35 hover:text-foreground cursor-pointer"
                      : "text-muted-foreground/30 opacity-40 cursor-not-allowed"
                  }`}
                title={isCompatible ? `Switch to ${item.label} view` : `${item.label} view is incompatible with this data shape`}
              >
                {item.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* 1. STAT CARDS */}
      {renderType === "stat" && data.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
          {headers
            .map(header => {
              const val = data[0][header]
              return { label: header, value: String(val) }
            })
            .filter(k => k.value.length < 35 && k.label !== "__row_index")
            .map((kpi, i) => (
              <motion.div
                key={kpi.label}
                className="rounded-xl border border-border/60 bg-card/70 m-0.5 p-4 shadow-md backdrop-blur-sm transition-all hover:border-primary/20"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, delay: i * 0.05 }}
              >
                <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">{kpi.label}</p>
                <p className="mt-1.5 text-2xl font-bold text-foreground tracking-tight">
                  {kpi.value}
                </p>
              </motion.div>
            ))}
        </div>
      )}

      {/* 2. LINE CHART */}
      {renderType === "line" && activeVizKeys.xAxisKey && activeVizKeys.yAxisKeys && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <LineIcon className="h-4 w-4 text-primary" />
              <span className="text-xs font-semibold text-foreground/80 tracking-wide uppercase">
                {finalTitle}
              </span>
            </div>
            {subtitle && <span className="text-[10px] text-muted-foreground">{subtitle}</span>}
          </div>

          <div className="h-52 w-full pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                <defs>
                  {activeVizKeys.yAxisKeys.map((key, i) => {
                    const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"]
                    return (
                      <linearGradient key={key} id={`glow-${key}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={colors[i % colors.length]} stopOpacity={0.3} />
                        <stop offset="95%" stopColor={colors[i % colors.length]} stopOpacity={0.0} />
                      </linearGradient>
                    )
                  })}
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" strokeOpacity={0.5} vertical={false} />
                <XAxis
                  dataKey={activeVizKeys.xAxisKey}
                  stroke="var(--muted-foreground)"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  dy={6}
                />
                <YAxis
                  stroke="var(--muted-foreground)"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => typeof v === 'number' ? v.toLocaleString() : v}
                  dx={-6}
                />
                <Tooltip content={<CustomTooltip />} />
                <Legend
                  verticalAlign="top"
                  height={32}
                  iconSize={8}
                  iconType="circle"
                  wrapperStyle={{ fontSize: 10, color: "var(--muted-foreground)" }}
                />
                {activeVizKeys.yAxisKeys.map((key, i) => {
                  const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"]
                  return (
                    <Line
                      key={key}
                      type="monotone"
                      dataKey={key}
                      stroke={colors[i % colors.length]}
                      strokeWidth={2}
                      dot={{ r: 2.5, strokeWidth: 1, fill: "var(--background)" }}
                      activeDot={{ r: 4.5, strokeWidth: 0 }}
                      animationDuration={600}
                    />
                  )
                })}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* 3. BAR CHART */}
      {renderType === "bar" && activeVizKeys.xAxisKey && activeVizKeys.yAxisKeys && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <BarChart3 className="h-4 w-4 text-primary" />
              <span className="text-xs font-semibold text-foreground/80 tracking-wide uppercase">
                {finalTitle}
              </span>
            </div>
            {subtitle && <span className="text-[10px] text-muted-foreground">{subtitle}</span>}
          </div>

          <div className="h-52 w-full pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                <defs>
                  <linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.8} />
                    <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0.2} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" strokeOpacity={0.5} vertical={false} />
                <XAxis
                  dataKey={activeVizKeys.xAxisKey}
                  stroke="var(--muted-foreground)"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  dy={6}
                />
                <YAxis
                  stroke="var(--muted-foreground)"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => typeof v === 'number' ? v.toLocaleString() : v}
                  dx={-6}
                />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey={activeVizKeys.yAxisKeys[0]} radius={[4, 4, 0, 0]} maxBarSize={45} animationDuration={500}>
                  {data.map((entry: any, index: number) => {
                    const finalColor = entry.rawColor ? getThemeColor(entry.rawColor) : "url(#barGradient)"
                    return <Cell key={`cell-${index}`} fill={finalColor} />
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* 4. SCATTER PLOT */}
      {renderType === "scatter" && activeVizKeys.xAxisKey && activeVizKeys.yAxisKeys && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Compass className="h-4 w-4 text-primary animate-pulse" />
              <span className="text-xs font-semibold text-foreground/80 tracking-wide uppercase">
                {finalTitle}
              </span>
            </div>
            <span className="text-[10px] text-muted-foreground">Scatter Correlation Plot</span>
          </div>

          <div className="h-52 w-full pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" strokeOpacity={0.5} vertical={false} />
                <XAxis
                  type="number"
                  dataKey={activeVizKeys.xAxisKey}
                  name={activeVizKeys.xAxisKey}
                  stroke="var(--muted-foreground)"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  dy={6}
                />
                <YAxis
                  type="number"
                  dataKey={activeVizKeys.yAxisKeys[0]}
                  name={activeVizKeys.yAxisKeys[0]}
                  stroke="var(--muted-foreground)"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => typeof v === 'number' ? v.toLocaleString() : v}
                  dx={-6}
                />
                <Tooltip content={<CustomTooltip />} />
                <Scatter name={`${activeVizKeys.xAxisKey} vs ${activeVizKeys.yAxisKeys[0]}`} data={data} fill="var(--chart-1)">
                  {data.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill="var(--chart-1)" fillOpacity={0.7} stroke="var(--chart-1)" strokeWidth={1} />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* 5. HEATMAP GRID */}
      {renderType === "heatmap" && activeVizKeys.xAxisKey && activeVizKeys.yAxisKeys && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
              <span className="text-xs font-semibold text-foreground/80 tracking-wide uppercase">
                {finalTitle}
              </span>
            </div>
            <span className="text-[10px] text-muted-foreground">
              Heatmap grid of {activeVizKeys.yAxisKeys[1]} by {activeVizKeys.xAxisKey} & {activeVizKeys.yAxisKeys[0]}
            </span>
          </div>

          <div className="overflow-x-auto pb-2">
            <div className="min-w-[400px] select-none p-1">
              <div className="flex">
                <div className="w-16 flex-shrink-0 text-[8px] font-bold text-muted-foreground/40 border-r border-border/10 pr-2 text-right self-end pb-1 truncate">
                  {activeVizKeys.yAxisKeys[0]} \ {activeVizKeys.xAxisKey}
                </div>
                {Array.from(new Set(data.map(d => String(d[activeVizKeys.xAxisKey!])))).slice(0, 8).map(x => (
                  <div key={x} className="flex-1 text-center text-[9px] font-semibold text-muted-foreground truncate px-1">
                    {x}
                  </div>
                ))}
              </div>

              <div className="space-y-1 mt-1">
                {Array.from(new Set(data.map(d => String(d[activeVizKeys.yAxisKeys![0]])))).slice(0, 8).map(y => {
                  const xLabels = Array.from(new Set(data.map(d => String(d[activeVizKeys.xAxisKey!])))).slice(0, 8)
                  const valKey = activeVizKeys.yAxisKeys![1]
                  const values = data.map(d => Number(d[valKey]) || 0)
                  const maxVal = Math.max(...values, 1)

                  const rowLookup: Record<string, number> = {}
                  data.forEach(d => {
                    if (String(d[activeVizKeys.yAxisKeys![0]]) === y) {
                      rowLookup[String(d[activeVizKeys.xAxisKey!])] = Number(d[valKey]) || 0
                    }
                  })

                  return (
                    <div key={y} className="flex items-center">
                      <div className="w-16 flex-shrink-0 text-[9px] font-semibold text-muted-foreground/80 text-right pr-2 truncate">
                        {y}
                      </div>
                      {xLabels.map(x => {
                        const val = rowLookup[x] || 0
                        const ratio = maxVal > 0 ? val / maxVal : 0
                        const bgCol = ratio > 0
                          ? `rgba(6, 182, 212, ${0.15 + ratio * 0.75})`
                          : "rgba(255, 255, 255, 0.02)"

                        return (
                          <div
                            key={x}
                            style={{ backgroundColor: bgCol }}
                            className="flex-1 h-6 rounded-md m-0.5 border border-transparent hover:border-cyan-400/50 hover:scale-105 transition-all flex items-center justify-center cursor-help"
                            title={`${x} x ${y}: ${val}`}
                          >
                            <span className="text-[9px] font-bold text-white/90">
                              {val > 0 ? val.toLocaleString() : ""}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 6. GEOSPATIAL MAP */}
      {renderType === "geo" && (
        <GeoMap
          rows={rows}
          headers={headers}
          mode={geoMode}
          onModeChange={handleGeoModeChange}
          queryResultId={currentQueryResultId}
        />
      )}

      {/* 7. DISTINCT VALUES LIST/CARD VIEW */}
      {renderType === "list" && activeVizKeys.xAxisKey && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Compass className="h-4 w-4 text-primary animate-spin-slow" />
              <span className="text-xs font-semibold text-foreground/80 tracking-wide uppercase">
                {finalTitle} (Distinct Values)
              </span>
            </div>
            <span className="text-[10px] text-muted-foreground">
              Found {data.length} distinct item{data.length !== 1 ? "s" : ""}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 max-h-72 overflow-y-auto pr-1 custom-scrollbar">
            {data.map((row, idx) => {
              const value = row[activeVizKeys.xAxisKey!];
              if (value === undefined || value === null || value === "") return null;
              return (
                <motion.div
                  key={`${value}-${idx}`}
                  className="rounded-xl border border-border/40 bg-[#0c0a09]/30 m-0.5 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-primary/30 hover:bg-[#0c0a09]/50 flex items-center gap-3"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: Math.min(idx * 0.03, 0.5) }}
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary border border-primary/20">
                    {idx + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Distinct Entry</p>
                    <p className="text-sm font-bold text-foreground truncate mt-0.5" title={String(value)}>
                      {String(value)}
                    </p>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  )
}
