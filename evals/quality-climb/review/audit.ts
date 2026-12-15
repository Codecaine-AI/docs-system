// One editorial decision per row. References name published examples, never
// votes. A new context needs its own question only if it changes the task.
export type Decision = {
  title: string
  guidance: string
  examples: string[]
  consistency: string
  lint: string
  evaluation: string
}

export type Topic = {
  id: string
  title: string
  decisions: Decision[]
}

function decision(title: string, guidance: string, evidence = "", evaluation = "", lint = "", finding = ""): Decision {
  const examples = evidence ? evidence.split(" ") : []
  return {
    title, guidance, examples, evaluation, lint,
    consistency: finding || (examples.length === 0 ? "Untested" : examples.length === 1 ? "One subject" : "Repeated across subjects"),
  }
}

// The topic ID reserves a slot. Only publishing five real pairs with that ID
// can turn a topic into a review. No placeholder documents or receipt keys.
export const plan: Topic[] = [
  { id: "instruction-context", title: "Wording and first impressions", decisions: [
    decision("Condition or action first?", "Compare two ordinary routing sentences of equal length. Keep warnings before risky actions.",
      "orchard-crates dog-show", "photo-kiosk", "", "Order varied across subjects"),
    decision("Use “you” or name the role?", "Test a single reader with two duties. Keep the actor explicit at handoffs.",
      "rink-opening harbor-lights", "", "", "Role wording varied"),
    decision("Define a term in parentheses or in a sentence?", "Hold definition length constant. Keep the definition at first use.",
      "loom-setup kite-lines", "photo-kiosk", "", "Format varied across subjects"),
    decision("Start with the answer or its scope?", "Test an opening where an exception changes who can use the answer.", "", "",
      "structure.opening-paragraph checks presence only."),
    decision("Task name or screen label in the heading?", "Test a task whose everyday name differs from the screen title. Preserve the exact label in the steps."),
  ] },
  { id: "guide-routes", title: "Finding your way between pages", decisions: [
    decision("Keep a long task together or split it by stage?", "Compare one page with a short overview that links to each stage."),
    decision("Repeat a prerequisite or link to it?", "Start from a child page and check whether a reader can begin safely."),
    decision("Use a linked index or direct headings on a long page?", "Find a late exception from the top. Short pages already have direct headings."),
    decision("Link back to the task or the exact step?", "Return from a settings page and resume an interrupted procedure."),
    decision("Put related links beside a step or at the end?", "Compare optional reference links while readers finish the main task."),
  ] },
  { id: "recovery-paths", title: "Checks and troubleshooting", decisions: [
    decision("Check each stage or verify once at the end?", "Compare reversible steps with an observable intermediate result.", "", "press-startup"),
    decision("Place recovery under a step or in a troubleshooting section?", "Keep the failure signal and remedy together. Test a single failed check."),
    decision("Sort errors by symptom or frequency?", "Use known incident counts and ask readers to find a rare error.",
      "support-silent-track", "print-desk", "", "One subject compared alphabetical and cause order"),
    decision("Show the escalation threshold first or after local checks?", "Compare a stop rule above a checklist with the same rule at its last step."),
    decision("Put support details in a copyable template or a checklist?", "Ask readers to gather an ID, time and exact error without exposing unrelated data."),
  ] },
  { id: "reference-density", title: "Dense tables and exceptions", decisions: [
    decision("Sort fields alphabetically or in screen order?", "Find one field while looking at the screen. Keep name lookup separate from ranking.",
      "lookups-trails", "", "", "One subject tested alphabetical and fastest first"),
    decision("Give a long exception a row or a linked note?", "Keep short exceptions in the affected cell. Test a multi-step exception separately.",
      "lookups-rink", "instrument-loans", "", "One short exception"),
    decision("Use features as rows or columns in a wide comparison?", "Check one required combination on a narrow page. Keep the option names visible.",
      "lookups-cabin", "rink-controls", "", "One small matrix. The eval accepts either orientation"),
    decision("Split a categorized lookup or keep a category column?", "Test a lookup across categories when several entries share a name.",
      "lookups-workshop"),
    decision("Put the condition or the result in the first column?", "Compare forward and reverse lookup with the same outcome repeated.",
      "lookups-sacks"),
  ] },
  { id: "example-context", title: "Code, files and API examples", decisions: [
    decision("Group long exchanges by case or by direction?", "For short calls keep the same order in both groups. Test multi-line replies with one exception.",
      "examples-bin-lookup annotations-practice exchanges-ferry exchanges-parcel exchanges-loom exchanges-stage exchanges-van",
      "aquarium-readings", "", "Short calls usually agree. One named case differed"),
    decision("Label output with a heading or a code annotation?", "Keep output copyable and identify the line that proves success.",
      "support-track-count examples-seed-tray annotations-spool", "rain-gauge", "", "Annotations helped after an inconclusive prose comparison"),
    decision("Place example inputs above the code or beside each use?", "Compare one input list with inline comments for several repeated parameters."),
    decision("Show a multi-file edit in an explorer or under headings?", "Separate navigation between files from reading the values inside them.",
      "caption-patch laundry-timers", "route-files", "", "Different tasks. Navigation and value lookup need different views"),
    decision("Explain a calculation with pseudocode or worked arithmetic?", "Use a language-neutral task where nobody needs a runnable program.",
      "examples-egg-cartons", "", "pseudocode.code-syntax checks notation only.", "One comparison with JavaScript"),
  ] },
  { id: "technical-views", title: "Reading technical views", decisions: [
    decision("Show conditional UI with a component tree or labeled states?", "Locate the condition that hides one control without reading source code.",
      "station-display oak-park-departures", "", "", "One inconclusive case and one follow-up"),
    decision("Mark the failing call in its frame or in a summary?", "Keep the call stack intact. Identify the first failing frame.",
      "receipt-template-miss", "", "", "One stack versus table comparison"),
    decision("Put the boundary rule on a stack or in a lead sentence?", "Identify where data crosses a layer without repeating the whole diagram.",
      "field-photo-storage", "", "stack.vague-boundary-rule checks wording only.", "One stack versus headings comparison"),
    decision("Show a missing field inside a state example or beside it?", "Distinguish an absent field from a null value in a nested object.",
      "photo-crop", "", "state-shape.example-consistency checks the example.", "One case about rule placement"),
    decision("Organize operations by intent or by read and write?", "Compare an interaction surface with several operations per user task.",
      "seat-hold"),
  ] },
  { id: "diagram-reading", title: "Following a diagram", decisions: [
    decision("Repeat participants or use a shared overview?", "Follow a reply across two sequence diagrams after a long exchange.",
      "lunch-counter-ticket", "", "sequence.message-cap limits size only.", "One sequence versus outline comparison"),
    decision("Call out the blocker above a workflow or in the node?", "Locate a blocked dependency with branches collapsed.",
      "atlas-print-run", "", "", "One workflow versus bullet list"),
    decision("Draw an invalid transition or describe it below the diagram?", "Distinguish a rejected action from an available route on a state chart."),
    decision("Label optional relationships on the line or in a key?", "Find the record that can exist alone in a data model."),
    decision("Place elapsed time on the path or on a separate timeline?", "Follow a process with a long wait and a short action.",
      "bakery-rest-clock dough-fold-schedule", "", "", "A proportional diagram helped after an inconclusive schedule"),
  ] },
  { id: "chart-reading", title: "Charts with many values", decisions: [
    decision("Add a table or label points on a dense chart?", "Compare exact lookups across multiple series. Keep single-series category counts separate."),
    decision("Show a missing observation as a gap or a marked interval?", "Distinguish a missed reading from zero without inventing values.", "", "", "Check source values separately from display."),
    decision("Highlight one series or label all series equally?", "Find the series that first crosses a limit, then compare a second one."),
    decision("Show milestones on the schedule or in a list beside it?", "Find the deadline between two overlapping tasks.",
      "town-hall-bookings", "", "", "One schedule versus timeline comparison"),
    decision("Put a heatmap key above or beside the grid?", "Find two values on a narrow page without relying on color alone.",
      "library-return-desk", "", "", "One heatmap versus table comparison"),
  ] },
  { id: "embedded-media", title: "Screenshots, video and interactive examples", decisions: [
    decision("Show the full screen or a marked crop?", "Find a small control while keeping enough context to reach it."),
    decision("Use headings or captions for a multi-step image grid?", "Test three successive states. Keep a label for every image.",
      "train-labels", "", "media.image-grid-label-missing accepts either form.", "One two-panel example"),
    decision("Use timestamps or a short result summary for video?", "Find a checkpoint without playing the clip. Compare static frames and text.", "", "", "media.video-title-missing checks the title only."),
    decision("Introduce an app with an action or a description?", "Compare static posters. Predict the result before opening the app.", "", "", "media.app-embed-title-missing checks the title only."),
    decision("Explain an HTML example with a key or a before-and-after pair?", "Predict the effect of a control from still images. Keep the example offline.", "", "", "judge.html-visual-quality cannot establish comprehension."),
  ] },
]

// These work items use the scoped findings below. A single subject supports
// a local example, not a universal rule. Test transfer before tightening it.
export const implementation: Topic[] = [
  { id: "guide-copy", title: "Check instructions against the writing guide", decisions: [
    decision("Direct commands", "Start an instruction with the verb. Avoid describing what the reader does.",
      "costume-returns fossil-kit", "photo-kiosk"),
    decision("Control labels", "Give the exact control before its effect when explaining an action.",
      "choir-playback chess-clock", "photo-kiosk"),
    decision("Section headings", "Use a subject for reference and an action for a task. Avoid converting each subject to a question.",
      "headings boathouse-paddles", "honey-counter", "", "Depends on section purpose"),
    decision("Page organization", "Group work by task. On a short page, let the headings lead directly to each task.",
      "nursery-tray-collection archive-map-packing", "honey-counter", "", "Related short-page cases"),
    decision("Rule and example order", "Give the rule before its worked example. Define unfamiliar terms at first use.",
      "terminology shelf-trim-length meadow-flower-count", "reading-a-quilt-label", "", "Related definition and example tasks"),
    decision("Who can act", "State a source-backed role restriction in the first bold bullet under the task heading.", "",
      "ceramics-studio-bookings", "A reader must verify the restriction against the source.", "Explicit guide decision"),
    decision("One-time preparation", "Give setup its own heading before the task repeated each time.", "", "timing-a-relay", "", "Explicit guide decision"),
  ] },
  { id: "procedure-tests", title: "Test procedures and grouped results on new subjects", decisions: [
    decision("Required order", "Number the steps when changing their order would change the result.",
      "merge-conflict vase-shipment tea-brew", "press-startup", "structure.sequence-bullets can flag likely sequences."),
    decision("Task status", "Use a checklist for tracking independent items. Keep completed and pending items together.",
      "camera-kit book-stall", "", "", "Related packing and status cases"),
    decision("Step results", "Nest a result under the step that produces it. Keep reasons under the result they explain.",
      "reed-track-results kiln-inspection speaker-test", "trail-survey"),
    decision("Review feedback", "Nest examples under the requested change so readers can find the relevant comment.",
      "review-comment step-three-comment", "", "", "A nested follow-up clarified an inconclusive case"),
    decision("Publication scope", "Use concrete page names and group visibility by outcome.",
      "publish-scope festival-guide-publishing archive-links", "", "", "A concrete follow-up clarified an inconclusive case"),
    decision("Role handoffs", "Group consecutive actions by actor in a process outline. Mark the handoff explicitly.",
      "radio-clip-handoff observatory-tour"),
    decision("Repeated events", "Use chronological order to show a rescan. Preserve every repeated event.",
      "seed-tray-rescan nursery-daily-count", "", "", "One inconclusive case followed by a trace"),
    decision("Recovery without a status", "Match the next action to the last confirmed stage when no visible status is available.", "",
      "theater-ticket-desk", "Readers check the recovery action.", "Earlier full-page trials"),
  ] },
  { id: "callout-reader", title: "Align callout rendering and test all five tones", decisions: [
    decision("Callout boundary", "Keep short rules inside a titled callout as bullets. Leave unrelated follow-up actions outside.",
      "irreversible-reset catalog-permissions reset-lap-times spring-catalog-edits notes-ferry-boarding notes-quilt-wash notes-museum-workshop notes-market-stall notes-banner-trim",
      "resetting-a-field-recorder", "structure.callout-focus checks focus. The recorder eval still allows adjacent bullets.", "Controlled follow-ups agree across warning and info"),
    decision("Visible heading", "Show the title once across all five tones. Preserve the accessible tone. Check Workbench separately from the review reader.",
      "", "butterfly-house", "Use a rendering test for the title and accessible name.", "Explicit decision across tones"),
    decision("Preventing a mistake", "Lead with the action that prevents damage or loss.",
      "titles-cake-icing titles-photo-booth", "butterfly-house"),
    decision("Numeric limits", "Put the capacity or exact limit in the title when that determines the next action.",
      "titles-shelf-load tones-bag-storage", "lemonade-dispenser", "The eval checks the number and unit for its source."),
    decision("Information titles", "Name the subject when the bullets supply the detail.",
      "titles-skate-rental tones-orchard-pickup"),
    decision("Time restrictions", "Name the time window in the title when it controls entry.", "titles-studio-entry"),
    decision("Error titles", "Name the consequence so readers can identify the problem.", "tones-clay-tile"),
    decision("Success titles", "Name the next step after confirmation.", "tones-spring-play"),
    decision("Decision titles", "Explain the reason for the chosen option.", "tones-recital"),
    decision("Limited confirmation", "Put what the message proves and what it leaves uncertain in an info note after the steps.",
      "", "ceramics-studio-bookings", "Readers verify the claim against the source.", "Explicit guide decision"),
    decision("Checking the active setting", "Give the actual check its own heading after the note.", "", "tool-library-loans", "", "Explicit guide decision"),
  ] },
  { id: "table-tests", title: "Check table values and conditional bullets", decisions: [
    decision("Permissions", "Use a matrix to compare permissions across roles.",
      "editing-access theater-box-office", "rink-controls", "The eval checks the full permission matrix."),
    decision("Shared units", "Put a common unit in the column heading. Keep each cell numeric.",
      "units camp-tent-packs", "loom-spools", "The eval checks headers and exact values."),
    decision("Changes over time", "Use a before-and-after table for old and new items. Explain a shared example below the table.",
      "", "packing-bakery-orders", "", "Explicit guide decision"),
    decision("Similar fields", "Give each field on the screen its own row.", "", "tool-library-loans",
      "The eval checks field labels.", "Explicit guide decision"),
    decision("Actions after comparison", "Follow the field table with bullets. Bold the condition that selects each action.",
      "", "timing-a-relay", "writing.mixed-condition-bold advises on inconsistent emphasis only.", "Explicit guide decision"),
  ] },
  { id: "code-tests", title: "Check copyable commands, programs and file paths", decisions: [
    decision("Folder structure", "Use a file tree to locate files and distinguish sibling folders.",
      "festival-map ink-palette shop-menus trail-atlas", "route-files", "The eval checks complete paths."),
    decision("File purpose", "Put a short description on its file in the tree.", "kiln-schedules", "route-files"),
    decision("Paths in commands", "Use a full path when a working directory is uncertain.", "support-watch-folder"),
    decision("Reused inputs", "Name values reused across commands with variables.", "support-image-width"),
    decision("Default settings", "Show the effective default when the reader must verify the target.", "support-preview-port"),
    decision("Small edits", "Show a focused diff with enough unchanged context to locate the setting.",
      "examples-kiln-limit annotations-bell", "gallery-slides", "The eval checks the changed lines and section."),
    decision("Runnable code", "Give a complete short program when the reader will run it.", "annotations-hints", "shuttle-count"),
    decision("Explaining code", "Use inline comments in runnable examples. Keep the code valid when copied.",
      "examples-bracelet annotations-dive", "shuttle-count", "The eval detects comments. Readers check their meaning."),
    decision("Example values", "Show example calculations in code when readers need to use the expression.", "parking-fee", "seed-library-reservations"),
  ] },
  { id: "visual-tests", title: "Verify diagrams and charts at reading width", decisions: [
    decision("Branching rules", "Draw the decision and label each exit in a canvas flow.",
      "bike-hire-refund costume-coat-return bike-pickup-window", "framing-counter", "", "A diagram clarified an inconclusive table and pseudocode case"),
    decision("Optional steps", "Draw both paths and the point where they rejoin.",
      "optional-step claim-receipt-photo", "framing-counter", "", "A joined flow clarified an inconclusive procedure"),
    decision("System ownership", "Map short roles to exact names in a table. Explain duties in matching order.",
      "", "print-desk", "", "Earlier full-page trials"),
    decision("Narrow retry diagrams", "Keep the retry target, stop condition and exit visible. Stack checks in dependency order.",
      "", "", "Use a rendered width test. A schema cannot prove readability.", "Earlier full-page trials"),
    decision("Category counts", "Use horizontal bars with exact counts when readers compare sizes and look up values.",
      "", "book-returns", "The eval checks one series and every count.", "Explicit guide decision"),
    decision("Scatter labels", "Label the focal point with both values and units for exact lookup.",
      "courier-trip-times courier-longest-ride", "glider-trials", "The eval checks the data and focal point.", "Same data revisited for readability"),
    decision("Trends", "Use a line chart for a continuous trend over time.", "pier-cafe-wait"),
    decision("Two-axis priorities", "Use a quadrant chart to group priorities on two independent axes.", "trail-repair-priorities"),
    decision("Screenshot order", "Put the instruction immediately below the screenshot it explains.", "digest-control"),
    decision("Image comparison", "Use side-by-side images when the reader must spot a change.", "boat-crop"),
    decision("Preview boundary", "Use a divider to separate a preview from its final check.", "ticket-proof"),
  ] },
  { id: "whole-pages", title: "Check full-page rules against fresh source facts", decisions: [
    decision("Activation time", "When a saved value takes effect later, state when it starts before the first setup step.",
      "", "garden-center-orders", "", "Earlier full-page trials"),
    decision("Buttons and conditions", "Pair each exact button label with its copyable condition. Identify automatic events separately.",
      "", "seed-library-reservations", "The eval checks the expression and nearby label.", "Earlier full-page trials"),
    decision("Interrupted work", "Use a recovery table with a row for each visible status and a final row for a documented fallback.",
      "", "repair-shop-pickup", "Check the source labels. Readers verify that retrying is safe.", "Earlier full-page trials"),
    decision("First command", "Under a symptom heading, give the first diagnostic command. Keep its exceptions beside it.",
      "", "print-desk", "The eval checks command order.", "Earlier full-page trials"),
    decision("Parts of an identifier", "Show a complete identifier and explain each meaningful part in its own bullet.",
      "", "reading-a-quilt-label", "", "Earlier full-page trials"),
    decision("Lookup and routing", "Put exact values in a table before the compact flow that uses them.",
      "", "", "", "Earlier full-page trials"),
    decision("Shared capacity", "Distinguish simultaneous transfers from work that only one resource can perform at a time.",
      "", "print-desk", "", "Earlier full-page trials"),
    decision("Common configuration", "State scope limits, then give a complete working example before the reference tables.",
      "", "", "", "Earlier full-page trials"),
  ] },
  { id: "fixture-support", title: "Build safe fixtures and reader checks", decisions: [
    decision("Linked tasks", "Add a start page, destination and return check to the single-page writer suite.", "", "",
      "Check link targets automatically. Record task completion separately.", "No multi-page eval"),
    decision("Media fixtures", "Use local stills for video, HTML and app comparisons. Keep live embeds disabled.", "", "",
      "Catalog validation rejects all three live block types.", "Three block types lack static comparison fixtures"),
  ] },
]
