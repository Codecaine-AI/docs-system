import { type Comparison, code, p, table } from "../case"

const folder = p("Your terminal is in /projects/atlas. Tell Leaflet to watch the drafts folder inside this project.")
const resize = p("Use Tilepress to make a copy of lake.jpg that is 320 pixels wide.")
const check = code("reed check album", "bash")
const result = code("12 scanned, 2 skipped")
const meaning = p("Reed found 12 tracks in the album. It checked 10 and skipped 2.")
const preview = p("Run a local Folio preview on port 4300. Folio uses this port by default.")
const errors = ["Message", "Cause", "Fix"]
const missing = ["Clip missing", "Clip moved", "Relink the clip."]
const offline = ["Drive offline", "Drive unplugged", "Connect the drive."]
const muted = ["Audio muted", "Mute is on", "Unmute the track."]
const silent = ["Zero volume", "Level is at 0", "Raise the level."]

export const support: Comparison[] = [
  {
    id: "support-watch-folder",
    title: "Watching a folder",
    question: "Which version helps you set up the same watch in a different project?",
    A: [folder, code("leaflet watch drafts", "bash")],
    B: [folder, code("leaflet watch /projects/atlas/drafts", "bash")],
  },
  {
    id: "support-image-width",
    title: "Resizing a photo",
    question: "Which version helps you make a copy of coast.jpg that is 640 pixels wide?",
    A: [resize, code("tilepress copy lake.jpg --width 320", "bash")],
    B: [resize, code('photo=lake.jpg\nwidth=320\ntilepress copy "$photo" --width "$width"', "bash")],
  },
  {
    id: "support-track-count",
    title: "Checking an album",
    question: "Which version helps you tell how many tracks Reed checked?",
    A: [check, meaning, result],
    B: [check, result, meaning],
  },
  {
    id: "support-preview-port",
    title: "Starting a preview",
    question: "Which version helps you start Folio on port 4300?",
    A: [preview, code("folio preview --port 4300", "bash")],
    B: [preview, code("folio preview", "bash")],
  },
  {
    id: "support-silent-track",
    title: "A silent track",
    question: "Which version helps you check why a track in Spool is silent?",
    A: [
      p("Match the message in Spool’s track panel to a fix."),
      table(errors, [muted, missing, offline, silent]),
    ],
    B: [
      p("Match the message in Spool’s track panel to a fix."),
      table(errors, [muted, silent, missing, offline]),
    ],
  },
]
