import { type Comparison, block, p, h, bullet, table, code } from "../case"

export const systems: Comparison[] = [
  {
    id: "atlas-print-run",
    title: "Atlas print run",
    question: "What still needs approval before the printer can start the run?",
    A: [
      block("workflow-tree", {
        lanes: [
          { id: "press", label: "Press" },
          { id: "cover", label: "Cover" },
        ],
        nodes: [
          { id: "proofs", lane: "press", parents: [], status: "done", title: "Print the Proofs", points: [] },
          { id: "cover", lane: "cover", parents: ["proofs"], status: "active", title: "Approve the Cover Colors", points: [] },
          { id: "maps", lane: "press", parents: ["proofs"], status: "done", title: "Approve the Map Labels", points: [] },
          { id: "run", lane: "press", parents: ["maps", "cover"], status: "planned", title: "Start the Print Run", points: [] },
        ],
      }),
    ],
    B: [
      p("The proofs are ready. The two approvals can proceed in parallel."),
      bullet("Cover colors are under review."),
      bullet("Map labels are approved."),
      p("The printer will start the run once both checks pass."),
    ],
  },
  {
    id: "field-photo-storage",
    title: "Field photo storage",
    question: "Which part of the field app removes location data, and what reaches the server?",
    A: [
      h("On the phone"),
      p("The camera sends the original photo to the export filter. The filter strips GPS coordinates and uploads the photo."),
      h("On the server"),
      p("The photo archive stores the copy without GPS coordinates."),
    ],
    B: [
      block("stack", {
        nodes: [
          { name: "Camera", badge: "Phone", uses: "Original photo" },
          { name: "Export filter", badge: "Phone", detail: "Strips GPS coordinates.", uses: "Uploads the filtered photo" },
          { name: "Photo archive", badge: "Server", detail: "Stores the copy without GPS coordinates." },
        ],
      }),
    ],
  },
  {
    id: "receipt-template-miss",
    title: "Receipt template lookup",
    question: "When the receipt template is missing from the cache, which function reads it from disk and who calls it?",
    A: [
      table(
        ["Caller", "Calls", "When"],
        [
          ["sendReceipt()", "renderEmail()", "Always"],
          ["renderEmail()", "loadTemplate()", "Always"],
          ["loadTemplate()", "readCache()", "Always"],
          ["loadTemplate()", "readFile()", "Cache miss"],
        ],
      ),
    ],
    B: [
      block("call-stack", {
        frames: [
          {
            text: "sendReceipt()",
            frames: [
              {
                text: "renderEmail()",
                frames: [
                  {
                    text: "loadTemplate()",
                    frames: [
                      { text: "readCache()" },
                      { text: "cache miss", kind: "branch", frames: [{ text: "readFile()" }] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    ],
  },
  {
    id: "station-display",
    title: "Station display",
    question: "When the station loses its connection, what replaces the departures and what stays visible?",
    A: [
      block("component-tree", {
        nodes: [
          {
            text: "<StationDisplay>",
            nodes: [
              { text: "<StationName />" },
              { text: "online", kind: "branch", nodes: [{ text: "<Departures />" }] },
              { text: "else", kind: "branch", nodes: [{ text: "<OfflineNotice />" }] },
              { text: "<Clock />" },
            ],
          },
        ],
      }),
    ],
    B: [
      code(
        `<StationDisplay>
  <StationName />
  {online ? (
    <Departures />
  ) : (
    <OfflineNotice />
  )}
  <Clock />
</StationDisplay>`,
        "tsx",
      ),
    ],
  },
  {
    id: "bike-hire-refund",
    title: "Bike hire refunds",
    question: "A rider cancels exactly two hours before pickup. How much do they get back?",
    A: [
      table(
        ["Time of cancellation", "Refund"],
        [
          ["At least 24 hours before pickup", "100%"],
          ["At least 2 but less than 24 hours before pickup", "50%"],
          ["Any later cancellation", "0%"],
        ],
      ),
    ],
    B: [
      block("pseudocode", {}, `if pickup is at least 24 hours away
  return 100%
if pickup is at least 2 hours away
  return 50%
return 0%`),
    ],
  },
]
