import { type Comparison, type Fragment, block, bullet, code, group, h, p, table } from "../case"

const h3 = (text: string) => block("heading", { level: 3 }, text)
const step = (text: string) => block("list-item", { ordered: true }, text)
const note = (tone: string, title: string, text: string) => block("callout", { tone, title }, text)

// Six release stages. Each stage keeps its commands, output and notes in reading order.
const release: [string, Fragment[]][] = [
  ["Check the Workspace", [
    p("Open a terminal in the map folder. Confirm that the folder holds the north map and has no unsaved changes."),
    code("cairn status", "sh"),
    code("map      ridgeway-north\nchanges  0\nclean"),
    p("Continue when the last line reads clean. If the command lists files, save or discard those changes and run it again."),
  ]],
  ["Pull the Survey Data", [
    p("Download the newest survey for the north region. The pull needs the office network and takes about 4 minutes."),
    code("cairn pull --region north", "sh"),
    code("survey  north\nfiles   418\ndate    2026-12-02"),
    p("The last line shows the survey date. Write the date in the release note."),
    note("warning", "The survey must be 30 days old or newer", "With an older survey, stop and ask the survey team for a new upload."),
  ]],
  ["Build the Tiles", [
    p("Build the map tiles for zoom levels 8 to 14. The build takes about 25 minutes. Keep the terminal open until it ends."),
    code("cairn build --zoom 8-14", "sh"),
    code("zoom   8-14\ntiles  62,840"),
    p("Cairn writes the tiles to the out folder and prints the tile count. A normal north build has 61,000 to 64,000 tiles. Write the count in the release note."),
    note("info", "Zoom 15 needs 40 GB of free disk space", "Build it only when the release note asks for it."),
  ]],
  ["Check the Tiles", [
    p("Compare the tiles with the survey. The check reads every tile and takes about 6 minutes."),
    code("cairn check", "sh"),
    code("tiles  62,840\ngaps   0"),
    p("A passing check prints 0 gaps. If it prints 1 or more gaps, run the repair command."),
    code("cairn repair --gaps", "sh"),
    note("warning", "A repair deletes the damaged tiles", "Return to stage 3 and build again. Then repeat this check."),
  ]],
  ["Stage the Release", [
    p("Upload the tiles to the staging server under the tag for this month. The upload takes about 10 minutes."),
    code("cairn stage --tag 2026.12", "sh"),
    p("The command prints the address of the staging map. Open it in a browser and compare one trail in each of the three districts with the paper survey."),
    p("Check that the trail names are readable at zoom 12. If a name is wrong, correct the survey and start again at stage 2."),
    note("info", "Staging keeps a tag for 7 days", "After that, run this stage again before you publish."),
  ]],
  ["Publish the Release", [
    p("Publish the tag that you staged."),
    code("cairn publish --tag 2026.12", "sh"),
    p("Publishing takes about 2 minutes. Hikers see the new map after they reload the page."),
    p("The command prints the public map address. Send that address to the trail office and add it to the release note."),
    note("risk", "A published tag stays public", "To correct a mistake, publish a new tag with the next number, such as 2026.12.1."),
  ]],
]
const sentence = (title: string) => title[0] + title.slice(1).toLowerCase() + "."
function cairn(headings: boolean): Fragment[] {
  return [
    h("Publish a Trail Map Release"),
    p("Cairn builds the Ridgeway trail map from survey data. Publish a release on the first Monday of each month. A release has six stages and takes about 1 hour."),
    p("Before you start, connect to the office network and check that the disk has 12 GB of free space. Open the release note for this month. Then complete the stages in order."),
    ...release.flatMap(([title, parts], i) => headings
      ? [h3(`${i + 1}. ${title}`), ...parts]
      : [group(step(sentence(title)), ...parts)]),
    h3("After the Release"),
    p("File the release note in the Releases folder. Delete the out folder to free the disk space."),
  ]
}

// Each row is an action, its expected result and the recovery for a failed result.
const calibration = [
  ["Open the lid and press Batt.", "The display shows 3 or 4 bars.",
    "With 1 or 2 bars, fit a charged battery pack before you continue. A weak battery makes the readings drift."],
  ["Turn the service key to Test.", "The status light turns amber within 10 seconds.",
    "If the light stays green, turn the key back to Run. Wait 30 seconds and turn it to Test again."],
  ["Unscrew the probe cap and rinse the probe with clean water.", "The glass bulb is clear.",
    "If the bulb has a white film, soak the probe in clean water for 5 minutes and rinse it again."],
  ["Stand the probe in the pH 7 buffer and press Cal once.", "The display settles between 6.95 and 7.05 within 2 minutes.",
    "If the number keeps moving, lift the probe, shake off the drops and stand it in the buffer again."],
  ["Press Cal again to save the first point.", "The display shows P1 OK.",
    "If it shows P1 ERR, pour fresh pH 7 buffer and repeat step 4."],
  ["Rinse the probe, stand it in the pH 4 buffer and press Cal once.", "The display settles between 3.95 and 4.05 within 2 minutes.",
    "If it settles above 4.05, the buffer is old. Open a new bottle and repeat step 6."],
  ["Press Cal again to save the second point.", "The display shows a slope between 95 and 105.",
    "If the slope is outside that range, the probe is worn. Fit a new probe and start again at step 3."],
  ["Rinse the probe and fit the cap. Push the probe into the soil up to the white line.", "The moisture bar shows 2 or more segments within 1 minute.",
    "If it shows fewer, pour 1 cup of water around the probe and wait 5 minutes."],
  ["Turn the service key to Run.", "The status light turns green.",
    "If the light flashes red, the station did not save the calibration. Start again at step 2."],
  ["Press Read. Write the slope and the date on the card inside the lid.", "A new reading appears within 1 minute, with a pH between 4.0 and 9.0.",
    "If no reading appears, push the probe cable into socket B until it clicks. Then press Read again."],
]
function osprey(inline: boolean): Fragment[] {
  const lead = [
    h("Calibrate the Soil Station"),
    p("Calibrate the Osprey 3 station at the start of each growing season. Calibration sets the pH probe against two buffers of known pH. The work takes about 40 minutes."),
    p("Bring the grey service key and a jug of clean water. Bring a bottle of each buffer, pH 7 and pH 4. Check the result of every step before you continue."),
  ]
  const end = [
    h3("If a Step Fails Twice"),
    p("Stop the calibration and turn the service key to Run. Report the station number and the step number to the field office."),
  ]
  if (inline) return [...lead, ...calibration.map(([action, check, fix]) => group(step(action), bullet(check), bullet(fix))), ...end]
  return [
    ...lead, ...calibration.map(([action]) => step(action)),
    h3("Checks and Recovery"),
    ...calibration.flatMap(([, check, fix], i) => [p(`After step ${i + 1}`), bullet(check), bullet(fix)]),
    ...end,
  ]
}

const faults = [
  ["Slow heat", "46", "Book an element test."],
  ["Door open", "38", "Close the door until the latch clicks."],
  ["Probe fail", "31", "Push the probe plug in fully."],
  ["Power dip", "27", "Press Resume within 10 minutes."],
  ["Over target", "19", "Wait for 600 °C, then press Resume."],
  ["Vent blocked", "14", "Clear the vent with the brass rod."],
  ["Fan stall", "11", "Brush the fan grille."],
  ["Hold too long", "9", "Press Skip to end the hold."],
  ["Relay stuck", "7", "Switch off at the wall for 1 minute."],
  ["Program missing", "5", "Load the program from the card."],
  ["Clock reset", "3", "Set the date and time."],
  ["Probe drift", "2", "Fire a test cone on the middle shelf."],
  ["Cool too fast", "1", "Fit the top vent plug."],
]
function ember(alphabetical: boolean): Fragment[] {
  const rows = alphabetical ? [...faults].sort(([a], [b]) => a.localeCompare(b)) : faults
  return [
    h("Clear a Kiln Fault"),
    p("The Ember 9 controller stops the firing when it detects a fault. The top line of the display shows the fault name. The second line shows the segment and the kiln temperature."),
    h3("Before You Touch the Kiln"),
    bullet("Write the fault name and the kiln temperature in the firing book."),
    bullet("Keep the door closed above 200 °C."),
    h3("Faults Logged in 2026"),
    p("The studio logged 213 faults in 2026. " + (alphabetical ? "The table lists them in alphabetical order." : "The table lists them from most to least common.")),
    table(["Fault", "Cases", "Fix"], rows),
    h3("After the Fix"),
    bullet("Press Resume. The firing continues from the segment where it stopped."),
    bullet("If the same fault returns in the same firing, switch the kiln off at the wall. Then call the kiln lead."),
  ]
}

const setup = [
  "Install the Kestrel Desk app from the card in the box.",
  "Pull the orange transport lock out from under the scanner.",
  "Connect the scanner to the computer with the grey cable.",
  "In Kestrel Desk, set the save location to the Scans folder on the archive drive.",
  "Set the resolution to 3200 dpi and the file type to TIFF.",
]
const roll = [
  "Switch on the scanner. Wait 2 minutes for the lamp to warm up.",
  "Type the roll number in the Roll box, such as R-0412. The app saves the frames in a folder with that name.",
  "Wipe the film holder with the blue cloth. Load one strip of six frames with the dull side down.",
  "Choose Preview. Drag the frame lines until each frame sits in its box.",
  "Choose Scan. One strip takes about 4 minutes.",
  "Load, preview and scan each remaining strip of the roll in the same way.",
]
function kestrel(sections: boolean): Fragment[] {
  const lead = [
    h("Scan Film With the Kestrel 35"),
    p("The Kestrel 35 scans strips of 35 mm film into the Kestrel Desk app. A roll of 36 frames has six strips and takes about 30 minutes."),
  ]
  const end = [
    h3("Check the Scans"),
    bullet("Open the roll folder. It must hold 36 files, numbered from 01 to 36."),
    bullet("If a frame is cut off, load its strip again. Select only that frame and choose Scan."),
    bullet("Switch off the scanner and close the dust cover."),
  ]
  return sections
    ? [...lead, h3("Set Up the Scanner Once"), ...setup.map(step), h3("Scan Each Roll"), ...roll.map(step), ...end]
    : [...lead, p("Steps 1 to 5 set up the scanner. Do them once. Steps 6 to 11 scan a roll. Do them for each roll."),
      ...[...setup, ...roll].map(step), ...end]
}

// One entry per handoff action: the role that owns the item, the phase and the action.
const hut = [
  ["Radio Operator", "prepare", "08:30 · The old Radio Operator copies the 07:00 forecast into the weather log."],
  ["Cook", "prepare", "08:40 · The old Cook counts the pantry and writes the count on the pantry sheet."],
  ["Cook", "prepare", "08:50 · The old Cook reads the gas gauge and writes the reading in the gas log."],
  ["Warden", "prepare", "09:00 · The old Warden totals the bed nights of the week in the guest ledger."],
  ["Warden", "give", "09:15 · The old and the new Warden count the cash tin together. Both sign the cash sheet."],
  ["Warden", "give", "09:20 · The new Warden receives the guest ledger, the key ring and the cash sheet."],
  ["Cook", "give", "09:30 · The old and the new Cook walk through the pantry together. The new Cook initials the pantry sheet."],
  ["Cook", "give", "09:35 · The new Cook receives the pantry sheet and the gas log."],
  ["Radio Operator", "give", "09:45 · The old and the new Radio Operator make a test call to Valley Base on channel 12."],
  ["Radio Operator", "give", "09:50 · The new Radio Operator receives the weather log, the battery log and the spare handset."],
  ["Warden", "confirm", "10:00 · The new Warden writes the three names and roles on the handoff page of the guest ledger."],
  ["Radio Operator", "confirm", "10:05 · The new Radio Operator reports the new roles to Valley Base."],
]
function corrie(byRole: boolean): Fragment[] {
  const groups = byRole
    ? [["Warden", "Warden"], ["Cook", "Cook"], ["Radio Operator", "Radio Operator"]]
    : [["prepare", "Prepare the Records"], ["give", "Hand Over the Items"], ["confirm", "Confirm the Handoff"]]
  return [
    h("Hand Over Corrie Hut on Saturday"),
    p("Three volunteers run Corrie Hut. The roles rotate every Saturday morning. A handoff is complete when each new role holder has every listed item."),
    table(["Last Week", "This Week"], [["Warden", "Radio Operator"], ["Cook", "Warden"], ["Radio Operator", "Cook"]]),
    ...groups.flatMap(([key, title]) => [
      h3(title), ...hut.filter(entry => entry[byRole ? 0 : 1] === key).map(entry => bullet(entry[2])),
    ]),
    h3("If an Item Is Missing"),
    p("The new role holder does not sign or initial. Write the missing item on the handoff page and tell Valley Base in the 10:05 report."),
  ]
}

export const longTasks: Comparison[] = [
  {
    id: "lt-cairn-release", title: "Cairn map release",
    question: "The tile check prints 3 gaps. Which command do you run next, and which stage do you return to?",
    A: cairn(false), B: cairn(true),
  },
  {
    id: "lt-osprey-calibration", title: "Osprey soil station",
    question: "You save the second point and the display shows a slope of 91. What do you do, and at which step do you start again?",
    A: osprey(true), B: osprey(false),
  },
  {
    id: "lt-ember-faults", title: "Ember kiln faults",
    question: "The controller shows “Probe drift”. How many cases did the studio log in 2026, and what is the fix?",
    A: ember(true), B: ember(false),
  },
  {
    id: "lt-kestrel-scans", title: "Kestrel film scans",
    question: "You set up the scanner last month. What is the first step for the roll you scan today, and how long do you wait?",
    A: kestrel(false), B: kestrel(true),
  },
  {
    id: "lt-corrie-handoff", title: "Corrie Hut handoff",
    question: "You were the Cook last week. Which three items must you receive this Saturday, and which sheet must you sign?",
    A: corrie(true), B: corrie(false),
  },
]
