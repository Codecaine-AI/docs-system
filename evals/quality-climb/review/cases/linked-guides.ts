import { type Comparison, type Fragment, block, group, h, jump, p, pageLink, section, table } from "../case"

const step = (text: string) => block("list-item", { ordered: true }, text)

const linkItem = (fragment: Fragment): Fragment => ({ ...fragment, type: "list-item", props: { ordered: false } })

// Each child opens with its abstract. Only the hub decides whether to repeat it.
const plotGuides = [
  ["lg-plot-change", "Change a Plot", "Move a member to a different plot. The member keeps the same tenancy.", [
    "Find a free plot on the site map.",
    "Ask the member to sign a change slip.",
    "Write the new plot number on the member card.",
    "Mark the old plot as free on the site map.",
  ]],
  ["lg-plot-transfer", "Transfer a Plot", "Give a plot to a new holder when the current holder leaves the site.", [
    "Ask the current holder to sign a release slip.",
    "Ask the new holder to sign a tenancy form.",
    "Take the gate key from the current holder and give it to the new holder.",
    "File both papers in the red folder.",
  ]],
  ["lg-plot-share", "Share a Plot", "Add a second person to a plot. The current holder stays on the plot.", [
    "Ask the current holder to write the sharer’s name on the member card.",
    "Ask the sharer to sign a sharer form.",
    "Give the sharer a second gate key.",
    "File the sharer form in the blue folder.",
  ]],
  ["lg-plot-end", "End a Tenancy", "Close a tenancy when the holder leaves and no one takes over the plot.", [
    "Ask the holder to sign a release slip.",
    "Take the gate key from the holder.",
    "Mark the plot as free on the site map.",
    "File the release slip in the red folder.",
  ]],
] as const
function plotDesk(abstracts: boolean): Fragment[] {
  return [
    section("lg-plot-hub", "Plot Desk Guides"),
    p("Use these guides for requests at the Marsh Lane plot desk."),
    ...plotGuides.map(([id, title, abstract]) => group(linkItem(pageLink(title, id)), ...(abstracts ? [p(abstract)] : []))),
    ...plotGuides.flatMap(([id, title, abstract, steps]) => [
      section(id, title, true), p(abstract), ...steps.map(step), pageLink("Return to Plot Desk Guides", "lg-plot-hub"),
    ]),
  ]
}

const hiveChecks = [
  "Read the thermometer on the shed wall. Continue only at 14 °C or warmer.",
  "Put on the bee suit. Zip the veil fully closed.",
  "Light the smoker. Wait until it gives cool white smoke.",
  "Write your name and the hive number in the apiary log.",
].map(step)
const hiveRule = p("Complete these checks before you open any hive.")
const hiveTasks = [
  ["lg-hive-box", "Add a Honey Box", "Add a honey box when bees cover eight of the ten frames in the top box.", "Add the Box", [
    "Puff smoke into the hive entrance twice. Wait one minute.",
    "Lift the roof and the inner cover. Set them upside down on the grass.",
    "Lay a queen excluder flat on the top box.",
    "Set the honey box on the excluder. Check that all ten frames sit level.",
    "Replace the inner cover and the roof.",
    "Write “honey box added” and the date on the hive card.",
  ]],
  ["lg-hive-feed", "Feed a Colony", "Feed a colony in autumn when its hive weighs less than 18 kg.", "Fill the Feeder", [
    "Fill the jug with 2 liters of syrup from the shed.",
    "Puff smoke into the hive entrance twice. Wait one minute.",
    "Lift the roof. Place the feeder over the hole in the inner cover.",
    "Pour the syrup into the feeder up to the fill line.",
    "Replace the roof.",
    "Write “fed” and the date on the hive card.",
  ]],
] as const
function hive(shared: boolean): Fragment[] {
  const task = ([id, title, lead, action, steps]: typeof hiveTasks[number], first: boolean): Fragment[] => [
    section(id, title, !first), p(lead),
    h("Before You Start"),
    ...(shared ? [p("Complete the visit checks first."), pageLink("Prepare for a Hive Visit", "lg-hive-prep")] : [hiveRule, ...hiveChecks]),
    h(action), ...steps.map(step),
    pageLink("All Apiary Guides", "lg-hive-hub"),
  ]
  return [
    ...task(hiveTasks[0], true),
    ...(shared ? [
      section("lg-hive-prep", "Prepare for a Hive Visit", true), hiveRule, ...hiveChecks,
      ...hiveTasks.map(([id, title]) => pageLink("Return to " + title, id)),
    ] : []),
    section("lg-hive-hub", "Apiary Guides", true), p("Choose the task for this visit to the Hazel Bank apiary."),
    ...hiveTasks.map(([id, title]) => linkItem(pageLink(title, id))),
    ...task(hiveTasks[1], false),
  ]
}

const resume = "set the nozzle to 210 °C and resume Load Filament at step 3."
function filament(contextAtReturn: boolean): Fragment[] {
  const blocked = "If no plastic comes out, select Stop and clear the nozzle."
  return [
    section("lg-filament-load", "Load Filament"),
    p("Load a new spool of PLA filament into the Tern printer before a print job."),
    step("On the Tern screen, select Preheat. Wait until the nozzle reads 210 °C."),
    step("Cut the tip of the filament at an angle with the side cutters."),
    step("Push the filament into the feed tube until the gears grip it."),
    group(
      step("Select Load. A steady thread of plastic must come out of the nozzle within 30 seconds."),
      p(contextAtReturn ? blocked : blocked + " After you clear it, " + resume),
      pageLink("Clear a Blocked Nozzle", "lg-filament-clear"),
    ),
    step("Select Stop when the thread shows only the new color. Remove the waste thread with tweezers."),
    step("Print the test square from the Tools menu. Check that all four edges are solid."),
    section("lg-filament-clear", "Clear a Blocked Nozzle", true),
    p("Use this procedure when Load runs and no plastic comes out of the nozzle."),
    step("Set the nozzle to 240 °C and wait for the reading."),
    step("Push the cleaning needle up into the nozzle three times."),
    step("Open the feed lever. Push the filament down by hand for five seconds."),
    step("Set the nozzle to 90 °C and wait for the reading."),
    step("Pull the filament out of the feed tube in one smooth motion."),
    step("Look at the tip of the filament. A clean cone shows that the nozzle is clear."),
    p("If the tip is dark or ragged, cut it off and repeat steps 1 to 6 once. If the second tip is also ragged, switch the printer off and hang the red service tag."),
    ...(contextAtReturn ? [p("When the tip is clean, " + resume)] : []),
    linkItem(pageLink("Return to Load Filament", "lg-filament-load")),
  ]
}

const hangRefs = [
  ["lg-hang-hooks", "Hook Ratings", "Choose the hook by the weight of the framed print.", ["Weight (kg)", "Hook"], [
    ["Up to 5", "Single brass hook"],
    ["Over 5, up to 12", "Double steel hook"],
    ["Over 12", "Rail cleat. Ask the site team to fit it."],
  ]],
  ["lg-hang-fixings", "Wall Fixings", "Choose the fixing by the wall material on the room plan.", ["Wall material", "Fixing"], [
    ["Plasterboard", "Hollow-wall anchor"],
    ["Brick", "6 mm plug with a 40 mm screw"],
    ["Timber panel", "30 mm wood screw without a plug"],
  ]],
  ["lg-hang-heights", "Hanging Heights", "Measure from the floor to the center of the print.", ["Room", "Center height (cm)"], [
    ["Corridors", "150"],
    ["Meeting rooms", "145"],
    ["Reading room", "140"],
  ]],
] as const
function hanging(atFirstUse: boolean): Fragment[] {
  const links = hangRefs.map(([id, title]) => linkItem(pageLink(title, id)))
  const use = (text: string, i: number) => atFirstUse ? group(step(text), links[i]) : step(text)
  return [
    section("lg-hang-task", "Hang a Framed Print"),
    p("Use this guide to hang one framed print in a public room at Rowan House."),
    h("Choose the Fittings"),
    step("Weigh the print with the luggage scale. Write the weight on the job card."),
    use("Choose the hook for that weight.", 0),
    use("Find the wall material on the room plan. Choose the fixing for that material.", 1),
    h("Mark the Wall"),
    use("Mark the center height for the room on the wall in pencil.", 2),
    step("Hold the print with its center at the mark. Ask a second person to mark the wall behind the taut hanging wire."),
    step("Pass the cable detector over the hook mark. If the detector sounds, move the print 10 cm sideways and mark the wall again."),
    h("Fit the Hook"),
    step("Drill the hole and fit the fixing. Attach the hook."),
    step("Hang the print. Set a spirit level on the top edge and adjust the print."),
    step("Stick one felt pad behind each lower corner of the frame."),
    ...(atFirstUse ? [] : [h("Reference Pages"), ...links]),
    ...hangRefs.flatMap(([id, title, lead, columns, rows]) => [
      section(id, title, true), p(lead), table([...columns], rows.map(row => [...row])),
      pageLink("Return to Hang a Framed Print", "lg-hang-task"),
    ]),
  ]
}

const dinghyStages = [
  ["lg-dinghy-rinse", "Rinse and Dry the Boat", "Work on the wash pad. Salt and sand damage the fittings during storage.", [
    "Pull the drain plug from the stern and put it in the kit bag.",
    "Rinse the hull, the deck and the cockpit with fresh water. Start at the bow and work toward the stern.",
    "Rinse each pulley and cleat until it moves freely.",
    "Sponge the remaining water out of the cockpit.",
    "Leave the boat in the open air for 30 minutes before you remove the rig.",
  ]],
  ["lg-dinghy-rig", "Remove the Rig", "Two people must do this stage together. Keep every small part in the kit bag.", [
    "Lower both sails. Take the battens out of the mainsail and tape them together.",
    "Fold each dry sail loosely and put it in its bag. Hang a damp sail in the sail loft overnight before you fold it.",
    "Write the boat number on both sail bags.",
    "One person holds the mast upright. The other person removes the pins from the forestay and both shrouds.",
    "Lower the mast toward the stern. Carry it to the mast rack and lay it on the arm with the boat number.",
    "Put the pins and rings in the kit bag.",
  ]],
  ["lg-dinghy-hull", "Inspect the Hull", "Turn the boat over onto the two padded trestles. Take the ruler and the chalk from the winter kit.", [
    "Run your hand along the keel and both sides of the hull. Circle each scratch and crack with chalk.",
    "Measure each crack with the ruler.",
    "For a crack of 5 cm or shorter, write its position on the boat card.",
    "For a crack longer than 5 cm, tie a red tag to the bow ring. Write the position of the crack on the tag.",
    "Press the seal on each buoyancy tank hatch. Replace a seal that feels hard or flat.",
  ]],
  ["lg-dinghy-trolley", "Service the Trolley", "Service the launching trolley while the boat is on the trestles.", [
    "Check both tires. Inflate each tire to 1.5 bar.",
    "Spin each wheel. Add one pump of marine grease to a wheel that squeaks.",
    "Press each cradle pad. Glue down a loose pad and wait ten minutes.",
    "Turn the boat upright and lift it onto the trolley. Point the bow toward the trolley handle.",
    "Tie the bow ring to the trolley handle with the bow rope.",
  ]],
  ["lg-dinghy-store", "Cover and Store the Boat", "The storage place depends on the hull inspection.", [
    "Look at the bow ring.",
    "If the bow ring has no red tag, fit the winter cover and tighten the strap under the hull. Wheel the boat to its numbered bay in the boat shed.",
    "If the bow ring has a red tag, leave the cover off. Wheel the boat to the repair rack beside the workshop door.",
    "Chock both trolley wheels.",
    "Raise the bow onto the bow block so that rainwater drains through the open drain hole.",
  ]],
  ["lg-dinghy-record", "Record the Work", "Complete the records on the same day. The bosun plans the winter repairs from them.", [
    "Hang the kit bag on the mast rack hook with the boat number.",
    "On the boat card, tick each completed stage and write the date.",
    "Copy each crack position from the boat card or the red tag to the winter log in the clubhouse.",
    "Return the winter kit to the bosun’s locker.",
    "Give the boat card to the bosun.",
  ]],
] as const
function dinghy(chapters: boolean): Fragment[] {
  const link = chapters ? pageLink : jump
  const list = link("Return to the stage list", "lg-dinghy-start")
  return [
    section("lg-dinghy-start", "Store a Club Dinghy for Winter"),
    p("Complete these six stages for each dinghy at Heron Point Sailing Club when the season ends. Two people need about two hours for one boat."),
    p("Before you start, collect the winter kit and the boat card from the bosun’s locker. Move the boat to the wash pad beside the boat shed."),
    ...dinghyStages.map(([id, title]) => linkItem(link(title, id))),
    ...dinghyStages.flatMap(([id, title, lead, steps], i) => [
      section(id, title, chapters), p(lead), ...steps.map(step),
      ...(chapters && i < dinghyStages.length - 1 ? [pageLink("Continue to " + dinghyStages[i + 1][1], dinghyStages[i + 1][0]), list] : []),
    ]),
    list,
  ]
}

export const linkedGuides: Comparison[] = [
  {
    id: "lg-plot-desk", title: "Allotment plot desk",
    question: "A member is moving away and wants a neighbor to take over the plot. Which guide applies, and what must the neighbor sign?",
    A: plotDesk(true), B: plotDesk(false),
  },
  {
    id: "lg-hive-visit", title: "Apiary visit",
    question: "You start at Add a Honey Box. Which four checks come before you open the hive?",
    A: hive(true), B: hive(false),
  },
  {
    id: "lg-filament-load", title: "Printer filament",
    question: "No plastic comes out during Load, and you clear the nozzle. What nozzle temperature do you set next, and at which step do you resume?",
    A: filament(false), B: filament(true),
  },
  {
    id: "lg-print-hanging", title: "Framed print",
    question: "A 9 kg print goes on the brick wall of the reading room. Which hook and fixing do you use, and how high is the center of the print?",
    A: hanging(false), B: hanging(true),
  },
  {
    id: "lg-dinghy-winter", title: "Dinghy winter storage",
    question: "The hull has a 7 cm crack. What do you attach to the boat, and where do you store it?",
    A: dinghy(false), B: dinghy(true),
  },
]
