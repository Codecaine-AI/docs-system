import { type Comparison, block, p, h, bullet, table } from "../case"

const wait = {
  title: "Lunch line at the pier café",
  summary: "The wait peaked at noon and dropped by half in the next 30 minutes.",
}

const rides = {
  title: "Bike courier trips",
  summary: "Travel time generally rose with distance.",
}
const trips = [
  { id: "Trip 1", x: 1, y: 6 },
  { id: "Trip 2", x: 2, y: 9 },
  { id: "Trip 3", x: 3, y: 12 },
  { id: "Trip 4", x: 4, y: 32 },
  { id: "Trip 5", x: 5, y: 17 },
  { id: "Trip 6", x: 6, y: 21 },
  { id: "Trip 7", x: 7, y: 24 },
  { id: "Trip 8", x: 8, y: 26 },
]

const desk = {
  title: "Library returns per hour",
  summary: "The rush shifts from lunch to late afternoon as the week goes on.",
}
const returns = {
  rows: ["Mon", "Tue", "Wed", "Thu", "Fri"],
  cols: ["12 pm", "1 pm", "2 pm", "3 pm", "4 pm"],
  values: [
    [38, 35, 14, 10, 9],
    [34, 37, 16, 12, 10],
    [17, 26, 29, 23, 15],
    [11, 13, 19, 36, 39],
    [9, 12, 15, 38, 41],
  ],
}

const hall = {
  title: "May bookings for the town hall",
  summary: "Three groups booked the hall, and two of them need it at the same time.",
}

const repairs = {
  title: "Trail repairs by cost and use",
  summary: "The park rates each site from 0 to 1 for repair cost and foot traffic. Scores above 0.5 are high.",
}
const sites = [
  { id: "pond", name: "Pond", x: 0.3, y: 0.9 },
  { id: "ridge", name: "Ridge", x: 0.8, y: 0.8 },
  { id: "grove", name: "Grove", x: 0.1, y: 0.6 },
  { id: "creek", name: "Creek", x: 0.7, y: 0.4 },
  { id: "marsh", name: "Marsh", x: 0.2, y: 0.2 },
]

export const charts: Comparison[] = [
  {
    id: "pier-cafe-wait",
    title: "Café wait times",
    question: "How soon after the lunch rush did the wait return to its 11 am level?",
    A: [
      block("chart", {
        ...wait,
        chartType: "line",
        y: { label: "Wait", unit: "min" },
        data: {
          xType: "category",
          x: ["11 am", "11:30", "Noon", "12:30", "1 pm", "1:30"],
          series: [{ name: "Wait", values: [8, 14, 24, 12, 8, 5] }],
        },
      }),
    ],
    B: [
      h(wait.title),
      p(wait.summary),
      bullet("Before noon, the wait rose from 8 minutes at 11 am to 14 minutes at 11:30."),
      bullet("At noon, customers waited 24 minutes. By 12:30, they waited 12 minutes."),
      bullet("The wait fell to 8 minutes at 1 pm and 5 minutes at 1:30."),
    ],
  },
  {
    id: "courier-trip-times",
    title: "Courier trip times",
    question: "How far did the courier ride on the trip that took unusually long for its distance?",
    A: [
      h(rides.title),
      p(rides.summary),
      table(["Distance (km)", "Time (min)"], trips.map(({ x, y }) => [String(x), String(y)])),
    ],
    B: [
      block("chart", {
        ...rides,
        chartType: "scatter",
        x: { label: "Distance", unit: "km" },
        y: { label: "Time", unit: "min" },
        data: { points: trips },
      }),
    ],
  },
  {
    id: "library-return-desk",
    title: "Return desk staffing",
    question: "Which two consecutive hours should a second librarian cover on both Thursday and Friday?",
    A: [block("chart", { ...desk, chartType: "heatmap", data: returns })],
    B: [
      h(desk.title),
      p(desk.summary),
      table(["Day", ...returns.cols], returns.rows.map((day, i) => [day, ...returns.values[i]!.map(String)])),
    ],
  },
  {
    id: "town-hall-bookings",
    title: "Town hall bookings",
    question: "Which groups need to share the hall, and when do their bookings overlap?",
    A: [
      block("chart", {
        ...hall,
        chartType: "timeline",
        data: {
          events: [
            { id: "choir-in", date: "2027-05-04", label: "Choir starts" },
            { id: "band-in", date: "2027-05-06", label: "Band starts" },
            { id: "choir-out", date: "2027-05-08", label: "Choir ends" },
            { id: "band-out", date: "2027-05-10", label: "Band ends" },
            { id: "dance-in", date: "2027-05-12", label: "Dance starts" },
            { id: "dance-out", date: "2027-05-14", label: "Dance ends" },
          ],
        },
      }),
    ],
    B: [
      block("chart", {
        ...hall,
        chartType: "gantt",
        data: {
          tasks: [
            { id: "choir", task: "Choir", start: "2027-05-04", end: "2027-05-08" },
            { id: "band", task: "Band", start: "2027-05-06", end: "2027-05-10" },
            { id: "dance", task: "Dance", start: "2027-05-12", end: "2027-05-14" },
          ],
        },
      }),
    ],
  },
  {
    id: "trail-repair-priorities",
    title: "Trail repair priorities",
    question: "Which sites have high foot traffic and low repair costs?",
    A: [
      h(repairs.title),
      p(repairs.summary),
      table(["Site", "Cost", "Foot traffic"], sites.map(({ name, x, y }) => [name, String(x), String(y)])),
    ],
    B: [
      block("chart", {
        ...repairs,
        chartType: "quadrant",
        data: {
          xAxis: ["Low cost", "High cost"],
          yAxis: ["Low traffic", "High traffic"],
          items: sites,
        },
      }),
    ],
  },
]
